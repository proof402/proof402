package main

// A Model Context Protocol endpoint (POST /mcp), so an agent can use Proof402 with one
// line of client configuration. Streamable HTTP, stateless: every request is a complete
// JSON-RPC message answered with application/json; no sessions, no server-sent stream.
//
// Every tool is read-only. Nothing here can sign, spend or write: buying goes through
// the agent's own x402 client, with its own key (docs/integrate.md).

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/accounts/abi/bind"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"

	escbind "proof402.dev/indexer/bindings/escrow"
)

const mcpLatest = "2025-06-18"

var mcpVersions = map[string]bool{"2025-11-25": true, "2025-06-18": true, "2025-03-26": true, "2024-11-05": true}

const mcpInstructions = `Proof402 is escrow for agent payments: the buyer's payment is held in a contract and released to the seller only when an onchain verifier accepts the seller's proof; if nothing passes by the deadline the buyer takes the full amount back. These tools read the public Base Sepolia deployment (chain 84532). Amounts are USDC token units (6 decimals); each also has a *_usdc field. To confirm money really moved, use check_task_onchain rather than trusting the index. To buy, use any x402 client against https://proof402.isworking.dev/x402/audit (see read_doc "integrate"); these tools never sign or spend.`

type MCPServer struct {
	api   *APIServer
	files precompressed // the built site: read_doc serves its /docs/*.md, /SKILL.md, /llms.txt
}

type rpcReq struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcErr struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResp struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcErr         `json:"error,omitempty"`
}

func (m *MCPServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		// No server-initiated stream: the spec's answer to GET is 405.
		w.Header().Set("Allow", "POST")
		writeErr(w, http.StatusMethodNotAllowed, "this MCP endpoint answers POST only (Streamable HTTP, JSON responses)")
		return
	}
	body, err := io.ReadAll(r.Body)
	if err != nil {
		writeErr(w, http.StatusRequestEntityTooLarge, "request too large")
		return
	}
	trimmed := strings.TrimSpace(string(body))
	if strings.HasPrefix(trimmed, "[") { // a batch (protocol 2025-03-26)
		var reqs []rpcReq
		if json.Unmarshal(body, &reqs) != nil || len(reqs) == 0 || len(reqs) > 16 {
			writeJSON(w, 200, rpcResp{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcErr{-32700, "parse error"}})
			return
		}
		var out []rpcResp
		for _, q := range reqs {
			if resp, ok := m.handle(r.Context(), q); ok {
				out = append(out, resp)
			}
		}
		if len(out) == 0 {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		writeJSON(w, 200, out)
		return
	}
	var q rpcReq
	if json.Unmarshal(body, &q) != nil || q.JSONRPC != "2.0" || q.Method == "" {
		writeJSON(w, 200, rpcResp{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcErr{-32700, "parse error: expected one JSON-RPC 2.0 message"}})
		return
	}
	resp, ok := m.handle(r.Context(), q)
	if !ok { // a notification or a response from the client: accepted, nothing to say
		w.WriteHeader(http.StatusAccepted)
		return
	}
	writeJSON(w, 200, resp)
}

// handle answers one message; ok is false for notifications (no id).
func (m *MCPServer) handle(ctx context.Context, q rpcReq) (rpcResp, bool) {
	if len(q.ID) == 0 || string(q.ID) == "null" {
		return rpcResp{}, false
	}
	resp := rpcResp{JSONRPC: "2.0", ID: q.ID}
	switch q.Method {
	case "initialize":
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(q.Params, &p)
		v := mcpLatest
		if mcpVersions[p.ProtocolVersion] {
			v = p.ProtocolVersion
		}
		resp.Result = map[string]any{
			"protocolVersion": v,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo":      map[string]any{"name": "proof402", "title": "Proof402", "version": "1.0.0"},
			"instructions":    mcpInstructions,
		}
	case "ping":
		resp.Result = map[string]any{}
	case "tools/list":
		resp.Result = map[string]any{"tools": m.tools()}
	case "tools/call":
		var p struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if json.Unmarshal(q.Params, &p) != nil || p.Name == "" {
			resp.Error = &rpcErr{-32602, "invalid params: expected {name, arguments}"}
			break
		}
		if !m.known(p.Name) {
			resp.Error = &rpcErr{-32602, "unknown tool: " + p.Name}
			break
		}
		cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		resp.Result = m.call(cctx, p.Name, p.Arguments)
	default:
		resp.Error = &rpcErr{-32601, "method not found: " + q.Method}
	}
	return resp, true
}

// ---------------------------------------------------------------- tools

func readOnly(title string) map[string]any {
	return map[string]any{"title": title, "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}
}

func obj(props map[string]any, required ...string) map[string]any {
	s := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}

var taskIDProp = map[string]any{"type": "integer", "minimum": 0, "description": "The escrow's task id (as on the site: /tasks/{id})."}

func (m *MCPServer) docNames() []string {
	var names []string
	for p := range m.files {
		if strings.HasPrefix(p, "/docs/") && strings.HasSuffix(p, ".md") && strings.Count(p, "/") == 2 {
			names = append(names, strings.TrimSuffix(strings.TrimPrefix(p, "/docs/"), ".md"))
		}
	}
	if _, ok := m.files["/SKILL.md"]; ok {
		names = append(names, "skill")
	}
	if _, ok := m.files["/llms.txt"]; ok {
		names = append(names, "llms")
	}
	sort.Strings(names)
	return names
}

func (m *MCPServer) tools() []map[string]any {
	t := []map[string]any{
		{
			"name":        "get_status",
			"description": "The indexer's view of the chain: chain id, escrow and verifier addresses, latest indexed block, and whether the index is stale. Check this first if data looks old.",
			"inputSchema": obj(map[string]any{}),
			"annotations": readOnly("Indexer status"),
		},
		{
			"name":        "list_tasks",
			"description": "Escrow tasks, newest first. Filter by state or by a buyer or seller address to find an agent's own tasks.",
			"inputSchema": obj(map[string]any{
				"state":   map[string]any{"type": "string", "enum": []string{"Open", "Captured", "Reclaimed", "Voided"}, "description": "Open: money held. Captured: seller paid. Reclaimed: buyer refunded after the deadline. Voided: buyer cancelled before any proof."},
				"address": map[string]any{"type": "string", "pattern": "^0x[0-9a-fA-F]{40}$", "description": "Only tasks where this address is the buyer or the seller."},
				"limit":   map[string]any{"type": "integer", "minimum": 1, "maximum": 100, "default": 20},
			}),
			"annotations": readOnly("List tasks"),
		},
		{
			"name":        "get_task",
			"description": "One task: its committed terms (buyer, seller, verifier, amount, deadline, terms hash), state, settlement, and every proof submitted with the verifier's verdict.",
			"inputSchema": obj(map[string]any{"task_id": taskIDProp}, "task_id"),
			"annotations": readOnly("Get a task"),
		},
		{
			"name":        "get_receipt",
			"description": "The task's receipt: a self-describing JSON record of terms, proofs and outcome, with the transactions it was built from so each line can be checked on an explorer.",
			"inputSchema": obj(map[string]any{"task_id": taskIDProp}, "task_id"),
			"annotations": readOnly("Get a receipt"),
		},
		{
			"name":        "get_stats",
			"description": "Totals across all tasks: counts by state, amounts paid, refunded and held, and proofs accepted and rejected.",
			"inputSchema": obj(map[string]any{}),
			"annotations": readOnly("Totals"),
		},
		{
			"name":        "check_task_onchain",
			"description": "Reads the task from the escrow contract and the settlement transaction from the chain, and checks them against the index: settlement token, terms hash recomputed from the terms, terms, state, proof count, and who the money went to. Use before telling anyone money moved. It reads through this server's RPC connection; for a check that relies on nothing of Proof402's, see read_doc \"verify\".",
			"inputSchema": obj(map[string]any{"task_id": taskIDProp}, "task_id"),
			"annotations": map[string]any{"title": "Check a task against the chain", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": true},
		},
	}
	if names := m.docNames(); len(names) > 0 {
		t = append(t, map[string]any{
			"name":        "read_doc",
			"description": "Proof402's documentation as Markdown. \"skill\" is a step-by-step guide for agents (buying over x402, verifying, selling); \"llms\" is the index of everything; \"integrate\" covers paying and selling; \"api\" the HTTP API; \"verify\" independent checks with cast.",
			"inputSchema": obj(map[string]any{"name": map[string]any{"type": "string", "enum": names}}, "name"),
			"annotations": readOnly("Read the docs"),
		})
	}
	return t
}

func (m *MCPServer) known(name string) bool {
	for _, t := range m.tools() {
		if t["name"] == name {
			return true
		}
	}
	return false
}

// toolResult carries v both as structured content and as JSON text (for clients that
// read only text). Errors are tool results with isError, so the model can see them.
func toolResult(v any, err error) map[string]any {
	if err != nil {
		return map[string]any{"content": []map[string]any{{"type": "text", "text": err.Error()}}, "isError": true}
	}
	b, _ := json.MarshalIndent(v, "", "  ")
	return map[string]any{"content": []map[string]any{{"type": "text", "text": string(b)}}, "structuredContent": v, "isError": false}
}

func (m *MCPServer) call(ctx context.Context, name string, raw json.RawMessage) map[string]any {
	var args struct {
		TaskID  *int64 `json:"task_id"`
		State   string `json:"state"`
		Address string `json:"address"`
		Limit   int    `json:"limit"`
		Name    string `json:"name"`
	}
	if len(raw) > 0 && string(raw) != "null" {
		if err := json.Unmarshal(raw, &args); err != nil {
			return toolResult(nil, fmt.Errorf("invalid arguments: %v", err))
		}
	}
	needTask := func() (*Task, error) {
		if args.TaskID == nil {
			return nil, fmt.Errorf("task_id is required")
		}
		t, err := m.api.Store.GetTask(m.api.ChainID, m.api.EscrowHex, *args.TaskID)
		if err != nil {
			return nil, err
		}
		if t == nil {
			return nil, fmt.Errorf("task %d not found on chain %d (escrow %s); list_tasks shows the ids that exist", *args.TaskID, m.api.ChainID, m.api.EscrowHex)
		}
		return t, nil
	}

	switch name {
	case "get_status":
		return toolResult(m.api.healthPayload(), nil)

	case "get_stats":
		st, err := m.api.Store.Stats(m.api.ChainID)
		if err != nil {
			return toolResult(nil, err)
		}
		st.ByState = orEmpty(st.ByState)
		return toolResult(st, nil)

	case "list_tasks":
		tasks, err := m.api.Store.ListTasks(m.api.ChainID)
		if err != nil {
			return toolResult(nil, err)
		}
		limit := args.Limit
		if limit <= 0 {
			limit = 20
		}
		if limit > 100 {
			limit = 100
		}
		addr := strings.ToLower(args.Address)
		out := []map[string]any{}
		total := 0
		for i := len(tasks) - 1; i >= 0; i-- {
			t := tasks[i]
			if args.State != "" && t.State != args.State {
				continue
			}
			if addr != "" && strings.ToLower(t.Buyer) != addr && strings.ToLower(t.Seller) != addr {
				continue
			}
			total++
			if len(out) < limit {
				out = append(out, taskSummary(&t))
			}
		}
		return toolResult(map[string]any{"tasks": out, "returned": len(out), "matching": total}, nil)

	case "get_task":
		t, err := needTask()
		if err != nil {
			return toolResult(nil, err)
		}
		attempts, err := m.api.Store.ListAttempts(m.api.ChainID, m.api.EscrowHex, t.TaskID)
		if err != nil {
			return toolResult(nil, err)
		}
		if attempts == nil {
			attempts = []Attempt{}
		}
		return toolResult(map[string]any{"task": t, "amounts_usdc": usdcAmounts(t), "attempts": attempts, "page": fmt.Sprintf("https://proof402.isworking.dev/tasks/%d", t.TaskID)}, nil)

	case "get_receipt":
		t, err := needTask()
		if err != nil {
			return toolResult(nil, err)
		}
		attempts, err := m.api.Store.ListAttempts(m.api.ChainID, m.api.EscrowHex, t.TaskID)
		if err != nil {
			return toolResult(nil, err)
		}
		rc, err := BuildReceipt(t, attempts, m.api.VerifierVersion, m.api.Explorer)
		return toolResult(rc, err)

	case "check_task_onchain":
		t, err := needTask()
		if err != nil {
			return toolResult(nil, err)
		}
		res, err := m.api.checkOnchain(ctx, t)
		return toolResult(res, err)

	case "read_doc":
		key := "/docs/" + args.Name + ".md"
		switch args.Name {
		case "skill":
			key = "/SKILL.md"
		case "llms":
			key = "/llms.txt"
		}
		f, ok := m.files[key]
		if !ok || args.Name == "" || strings.ContainsAny(args.Name, "/.") {
			return toolResult(nil, fmt.Errorf("no document %q; available: %s", args.Name, strings.Join(m.docNames(), ", ")))
		}
		return map[string]any{"content": []map[string]any{{"type": "text", "text": string(f.raw)}}, "isError": false}
	}
	return toolResult(nil, fmt.Errorf("unknown tool %s", name))
}

// usdc renders token units (6 decimals) exactly: "99000" → "0.099".
func usdc(units string) string {
	n, ok := new(big.Int).SetString(units, 10)
	if !ok {
		return ""
	}
	q, r := new(big.Int).QuoRem(n, big.NewInt(1_000_000), new(big.Int))
	frac := strings.TrimRight(fmt.Sprintf("%06d", r.Int64()), "0")
	if len(frac) < 2 {
		frac += strings.Repeat("0", 2-len(frac))
	}
	return q.String() + "." + frac
}

func usdcAmounts(t *Task) map[string]string {
	out := map[string]string{"max_amount": usdc(t.MaxAmount)}
	for k, v := range map[string]*string{"payout": t.Payout, "fee": t.Fee, "refunded": t.Refunded} {
		if v != nil {
			out[k] = usdc(*v)
		}
	}
	return out
}

func taskSummary(t *Task) map[string]any {
	s := map[string]any{
		"task_id": t.TaskID, "state": t.State, "buyer": t.Buyer, "seller": t.Seller,
		"max_amount": t.MaxAmount, "max_amount_usdc": usdc(t.MaxAmount),
		"deadline": t.Deadline, "attempts": t.Attempts, "created_tx": t.CreatedTx,
	}
	if t.TerminalTx != nil {
		s["terminal_tx"] = *t.TerminalTx
	}
	if t.Payout != nil {
		s["payout_usdc"] = usdc(*t.Payout)
	}
	if t.Refunded != nil {
		s["refunded_usdc"] = usdc(*t.Refunded)
	}
	return s
}

// ---------------------------------------------------------------- onchain check

// Circle's USDC on Base Sepolia, the only token the public deployment settles in.
var baseSepoliaUSDC = common.HexToAddress("0x036CbD53842c5426634e7929541eC2318f3dCF7e")

var transferTopic = crypto.Keccak256Hash([]byte("Transfer(address,address,uint256)"))

var policyArgs = func() abi.Arguments {
	t, err := abi.NewType("tuple", "", []abi.ArgumentMarshaling{
		{Name: "version", Type: "uint16"}, {Name: "chainId", Type: "uint64"},
		{Name: "buyer", Type: "address"}, {Name: "seller", Type: "address"},
		{Name: "verifier", Type: "address"}, {Name: "target", Type: "address"},
		{Name: "invariantId", Type: "bytes32"}, {Name: "maxAmount", Type: "uint256"},
		{Name: "deadline", Type: "uint64"}, {Name: "salt", Type: "uint256"},
	})
	if err != nil {
		panic(err)
	}
	return abi.Arguments{{Type: t}}
}()

var chainStates = map[uint8]string{0: "None", 1: "Open", 2: "Captured", 3: "Reclaimed", 4: "Voided"}

type check struct {
	Name   string `json:"name"`
	Result string `json:"result"` // "pass", "fail" or "skipped"
	Detail string `json:"detail"`
}

func (a *APIServer) checkOnchain(ctx context.Context, t *Task) (map[string]any, error) {
	if a.Ingestor == nil || a.Ingestor.Client == nil {
		return nil, fmt.Errorf("this server has no chain connection")
	}
	client := a.Ingestor.Client
	escrow := common.HexToAddress(a.EscrowHex)
	caller, err := escbind.NewProof402EscrowCaller(escrow, client)
	if err != nil {
		return nil, err
	}
	opts := &bind.CallOpts{Context: ctx}
	var checks []check
	add := func(name string, ok bool, detail string) {
		r := "pass"
		if !ok {
			r = "fail"
		}
		checks = append(checks, check{name, r, detail})
	}

	token, err := caller.Token(opts)
	if err != nil {
		return nil, fmt.Errorf("reading token(): %v", err)
	}
	if a.ChainID == 84532 {
		add("settlement token is Circle USDC", token == baseSepoliaUSDC, "token() = "+token.Hex())
	} else {
		checks = append(checks, check{"settlement token is Circle USDC", "skipped", "token() = " + token.Hex() + " (not Base Sepolia)"})
	}

	onchain, err := caller.Tasks(opts, big.NewInt(t.TaskID))
	if err != nil {
		return nil, fmt.Errorf("reading tasks(%d): %v", t.TaskID, err)
	}
	p := onchain.Policy
	if onchain.State == 0 {
		add("task exists on chain", false, "tasks() returns state None: the escrow has no such task")
		return checkReport(a, t, checks), nil
	}
	enc, err := policyArgs.Pack(p)
	if err != nil {
		return nil, err
	}
	recomputed := crypto.Keccak256Hash(enc)
	stored := common.Hash(onchain.PolicyHash)
	add("terms hash recomputed from the terms", recomputed == stored, "keccak256(abi.encode(policy)) = "+recomputed.Hex()+", stored "+stored.Hex())
	add("index has the chain's terms hash", strings.EqualFold(t.PolicyHash, stored.Hex()), "index "+t.PolicyHash)

	var diffs []string
	cmp := func(field, idx, chain string) {
		if !strings.EqualFold(idx, chain) {
			diffs = append(diffs, fmt.Sprintf("%s: index %s, chain %s", field, idx, chain))
		}
	}
	cmp("buyer", t.Buyer, p.Buyer.Hex())
	cmp("seller", t.Seller, p.Seller.Hex())
	cmp("verifier", t.Verifier, p.Verifier.Hex())
	cmp("max_amount", t.MaxAmount, p.MaxAmount.String())
	cmp("deadline", fmt.Sprint(t.Deadline), fmt.Sprint(p.Deadline))
	detail := "buyer, seller, verifier, amount and deadline match"
	if len(diffs) > 0 {
		detail = strings.Join(diffs, "; ")
	}
	add("index terms match the chain", len(diffs) == 0, detail)
	add("state matches", chainStates[onchain.State] == t.State, fmt.Sprintf("chain %s, index %s", chainStates[onchain.State], t.State))
	add("proof count matches", int64(onchain.AttemptCount) == t.Attempts, fmt.Sprintf("chain %d, index %d", onchain.AttemptCount, t.Attempts))

	if t.TerminalTx != nil && *t.TerminalTx != "" {
		rcpt, err := client.TransactionReceipt(ctx, common.HexToHash(*t.TerminalTx))
		if err != nil {
			add("settlement transfer", false, "could not read the settlement transaction: "+err.Error())
		} else {
			var moves []string
			paidTo := map[common.Address]*big.Int{}
			for _, l := range rcpt.Logs {
				if l.Address != token || len(l.Topics) != 3 || l.Topics[0] != transferTopic {
					continue
				}
				from, to := common.BytesToAddress(l.Topics[1].Bytes()), common.BytesToAddress(l.Topics[2].Bytes())
				amt := new(big.Int).SetBytes(l.Data)
				moves = append(moves, fmt.Sprintf("%s → %s %s USDC", from.Hex(), to.Hex(), usdc(amt.String())))
				if from == escrow {
					if paidTo[to] == nil {
						paidTo[to] = new(big.Int)
					}
					paidTo[to].Add(paidTo[to], amt)
				}
			}
			payee, want := p.Seller, t.Payout
			if t.State != "Captured" {
				payee, want = p.Buyer, t.Refunded
			}
			got := paidTo[payee]
			ok := got != nil && want != nil && got.String() == *want
			d := "token transfers in " + *t.TerminalTx + ": " + strings.Join(moves, "; ")
			if len(moves) == 0 {
				d = "no token transfers in " + *t.TerminalTx
			}
			role := "seller named in the terms"
			if t.State != "Captured" {
				role = "buyer"
			}
			add("money went to the "+role, ok, d)
		}
	}
	return checkReport(a, t, checks), nil
}

func checkReport(a *APIServer, t *Task, checks []check) map[string]any {
	pass, fail := 0, 0
	for _, c := range checks {
		switch c.Result {
		case "pass":
			pass++
		case "fail":
			fail++
		}
	}
	return map[string]any{
		"task_id": t.TaskID, "chain_id": a.ChainID, "escrow": a.EscrowHex,
		"passed": pass, "failed": fail, "all_passed": fail == 0, "checks": checks,
		"note": "Read through this server's RPC connection. To check without relying on Proof402 at all, run the cast commands in read_doc \"verify\", or press \"Check against the chain\" on https://proof402.isworking.dev/tasks/" + fmt.Sprint(t.TaskID) + ".",
	}
}
