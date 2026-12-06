package main

// A Model Context Protocol endpoint (POST /mcp), so an agent can use Proof402 with one
// line of client configuration. Streamable HTTP, stateless: every request is a complete
// JSON-RPC message answered with application/json; no sessions, no server-sent stream.
//
// Every tool is read-only. Nothing here can sign, spend or write: buying goes through
// the agent's own x402 client, with its own key (docs/integrate.md).

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strconv"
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

const mcpInstructions = `Proof402 is escrow for agent payments: the buyer's payment is held in a contract and released to the seller only when an onchain verifier accepts the seller's proof; if nothing passes by the deadline the buyer takes the full amount back. These tools cover the public Base Sepolia deployment (chain 84532). Each returns exactly the JSON of the HTTP route named in its description, and _meta["proof402/signatures"] carries the index's signature over those bytes (keys: get_signing_keys). Amounts are USDC token units (6 decimals); list_tasks summaries add *_usdc decimals. To confirm money really moved, use check_task_onchain rather than trusting the index. Two tools act: attempt_heist and run_x402_demo send testnet transactions from the project's demo keys, never from yours. To buy for yourself, use any x402 client against https://proof402.isworking.dev/x402/audit (see read_doc "integrate"); no tool here signs with or spends your funds.`

type MCPServer struct {
	api    *APIServer
	files  precompressed // the built site: read_doc serves its /docs/*.md, /SKILL.md, /llms.txt
	routes http.Handler  // the API's own routes: every tool is answered by one of them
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
			if resp, ok := m.handle(context.WithValue(r.Context(), mcpReqKey{}, r), q); ok {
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
	resp, ok := m.handle(context.WithValue(r.Context(), mcpReqKey{}, r), q)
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

// The tools are the HTTP API, reached in-process: each tool names the API route it
// calls, so an MCP answer is byte for byte the API's answer to the same question, with
// the same signature (see sign.go). Parity between the two is by construction.

type toolSpec struct {
	def   map[string]any
	route func(args toolArgs) (method, path string, err error)
	// pair: a second route whose answer joins the first (get_task adds the attempts)
	pair func(args toolArgs) string
}

type toolArgs struct {
	TaskID     *int64 `json:"task_id"`
	AgentID    *int64 `json:"agent_id"`
	State      string `json:"state"`
	Address    string `json:"address"`
	Limit      int    `json:"limit"`
	Name       string `json:"name"`
	Capability string `json:"capability"`
	Endpoint   string `json:"endpoint"`
	Scheme     string `json:"scheme"`
}

func readOnly(title string) map[string]any {
	return map[string]any{"title": title, "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}
}

func acting(title string) map[string]any {
	return map[string]any{"title": title, "readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": true}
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

func (m *MCPServer) taskPath(args toolArgs, sub string) (string, string, error) {
	if args.TaskID == nil {
		return "", "", fmt.Errorf("task_id is required")
	}
	return http.MethodGet, fmt.Sprintf("/v1/tasks/%d/%d%s", m.api.ChainID, *args.TaskID, sub), nil
}

func get(path string) func(toolArgs) (string, string, error) {
	return func(toolArgs) (string, string, error) { return http.MethodGet, path, nil }
}

func (m *MCPServer) specs() []toolSpec {
	s := []toolSpec{
		{def: map[string]any{
			"name":        "get_status",
			"description": "GET /health. The indexer's view of the chain: chain id, escrow and verifier addresses, latest indexed block, and whether the index is stale. Check this first if data looks old.",
			"inputSchema": obj(map[string]any{}),
			"annotations": readOnly("Indexer status"),
		}, route: get("/health")},
		{def: map[string]any{
			"name":        "list_tasks",
			"description": "GET /v1/tasks?state=&address=&limit=. Escrow tasks, newest first. Filter by state or by a buyer or seller address to find an agent's own tasks.",
			"inputSchema": obj(map[string]any{
				"state":   map[string]any{"type": "string", "enum": []string{"Open", "Captured", "Reclaimed", "Voided"}, "description": "Open: money held. Captured: seller paid. Reclaimed: buyer refunded after the deadline. Voided: buyer cancelled before the deadline."},
				"address": map[string]any{"type": "string", "pattern": "^0x[0-9a-fA-F]{40}$", "description": "Only tasks where this address is the buyer or the seller."},
				"limit":   map[string]any{"type": "integer", "minimum": 1, "maximum": 100, "default": 20},
			}),
			"annotations": readOnly("List tasks"),
		}, route: func(a toolArgs) (string, string, error) {
			q := url.Values{}
			if a.State != "" {
				q.Set("state", a.State)
			}
			if a.Address != "" {
				q.Set("address", a.Address)
			}
			limit := a.Limit
			if limit <= 0 {
				limit = 20
			}
			q.Set("limit", strconv.Itoa(limit))
			return http.MethodGet, "/v1/tasks?" + q.Encode(), nil
		}},
		{def: map[string]any{
			"name":        "get_task",
			"description": "GET /v1/tasks/{chain}/{id} and its /attempts. One task: its committed terms (buyer, seller, verifier, amount, deadline, terms hash), state, settlement, and every proof submitted with the verifier's verdict.",
			"inputSchema": obj(map[string]any{"task_id": taskIDProp}, "task_id"),
			"annotations": readOnly("Get a task"),
		}, route: func(a toolArgs) (string, string, error) { return m.taskPath(a, "") },
			pair: func(a toolArgs) string { _, p, _ := m.taskPath(a, "/attempts"); return p }},
		{def: map[string]any{
			"name":        "get_receipt",
			"description": "GET /v1/tasks/{chain}/{id}/receipt. The task's receipt: a self-describing JSON record of terms, proofs and outcome, with the transactions it was built from so each line can be checked on an explorer.",
			"inputSchema": obj(map[string]any{"task_id": taskIDProp}, "task_id"),
			"annotations": readOnly("Get a receipt"),
		}, route: func(a toolArgs) (string, string, error) { return m.taskPath(a, "/receipt") }},
		{def: map[string]any{
			"name":        "check_task_onchain",
			"description": "GET /v1/tasks/{chain}/{id}/check. Reads the task from the escrow contract and the settlement transaction from the chain, and checks them against the index: settlement token, terms hash recomputed from the terms, terms, state, proof count, and who the money went to. Use before telling anyone money moved. It reads through this server's RPC connection; for a check that relies on nothing of Proof402's, see read_doc \"verify\".",
			"inputSchema": obj(map[string]any{"task_id": taskIDProp}, "task_id"),
			"annotations": map[string]any{"title": "Check a task against the chain", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": true},
		}, route: func(a toolArgs) (string, string, error) { return m.taskPath(a, "/check") }},
		{def: map[string]any{
			"name":        "get_stats",
			"description": "GET /v1/stats. Totals across all tasks: counts by state, amounts paid, refunded and held, and proofs accepted and rejected.",
			"inputSchema": obj(map[string]any{}),
			"annotations": readOnly("Totals"),
		}, route: get("/v1/stats")},
		{def: map[string]any{
			"name":        "list_agents",
			"description": "GET /v1/agents?capability=. Agents registered in the ERC-8004 registry: wallet, registration file, the services each sells over x402 (with capabilities), and its ENS name checked both ways. Use capability to find a seller (e.g. \"exploit-audit\", \"btc-risk-signal\").",
			"inputSchema": obj(map[string]any{"capability": map[string]any{"type": "string", "description": "Only agents with an x402 service offering this capability."}}),
			"annotations": map[string]any{"title": "List agents", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": true},
		}, route: func(a toolArgs) (string, string, error) {
			if a.Capability != "" {
				return http.MethodGet, "/v1/agents?capability=" + url.QueryEscape(a.Capability), nil
			}
			return http.MethodGet, "/v1/agents", nil
		}},
		{def: map[string]any{
			"name":        "get_agent",
			"description": "GET /v1/agents/{agentId}. One registered agent, with its name check: the name must resolve to the agent's wallet and carry the ENSIP-25 record for this registry entry.",
			"inputSchema": obj(map[string]any{"agent_id": map[string]any{"type": "integer", "minimum": 1}}, "agent_id"),
			"annotations": map[string]any{"title": "Get an agent", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": true},
		}, route: func(a toolArgs) (string, string, error) {
			if a.AgentID == nil {
				return "", "", fmt.Errorf("agent_id is required")
			}
			return http.MethodGet, fmt.Sprintf("/v1/agents/%d", *a.AgentID), nil
		}},
		{def: map[string]any{
			"name":        "get_payment_offer",
			"description": "GET an x402 seller endpoint without paying: returns the 402 answer with its payment terms (scheme, amount, payTo, network, deadline). Read it before paying with your own x402 client. Endpoints are listed by list_agents.",
			"inputSchema": obj(map[string]any{"endpoint": map[string]any{"type": "string", "description": "A Proof402 x402 endpoint, e.g. https://proof402.isworking.dev/x402/audit"}}, "endpoint"),
			"annotations": map[string]any{"title": "Read a payment offer", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": true},
		}, route: func(a toolArgs) (string, string, error) {
			u, err := url.Parse(a.Endpoint)
			if err != nil || (u.Host != "" && u.Host != siteHost) || !strings.HasPrefix(u.Path, "/x402/") || strings.Contains(u.Path, "..") {
				return "", "", fmt.Errorf("endpoint must be a Proof402 x402 endpoint (https://%s/x402/…)", siteHost)
			}
			return http.MethodGet, u.RequestURI(), nil
		}},
		{def: map[string]any{
			"name":        "get_heist_status",
			"description": "GET /v1/heist. The public theft challenge: the escrow's USDC balance, the demo attacker's address, and whether a live attempt is available now.",
			"inputSchema": obj(map[string]any{}),
			"annotations": map[string]any{"title": "Heist status", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": true},
		}, route: get("/v1/heist")},
		{def: map[string]any{
			"name":        "attempt_heist",
			"description": "POST /v1/heist. Submits a forged proof against a task from the server's demo attacker key (never yours) and reports the chain's verdict: the escrow refuses it and no money moves. Rate-limited; when no live attempt is available it returns a recorded one marked fallback.",
			"inputSchema": obj(map[string]any{"task_id": taskIDProp}, "task_id"),
			"annotations": acting("Try to steal from the escrow"),
		}, route: func(a toolArgs) (string, string, error) {
			if a.TaskID == nil {
				return "", "", fmt.Errorf("task_id is required")
			}
			return http.MethodPost, "/v1/heist", nil
		}},
		{def: map[string]any{
			"name":        "run_x402_demo",
			"description": "POST /x402/demo. Runs one live purchase from the project's demo buyer (its testnet USDC, never yours) against the audit seller and returns every step with transactions. scheme \"exact\" uses a stock x402 client; \"proof402-escrow\" opens the escrow directly. Rate-limited; may return a recorded run marked fallback.",
			"inputSchema": obj(map[string]any{"scheme": map[string]any{"type": "string", "enum": []string{"exact", "proof402-escrow"}, "default": "exact"}}),
			"annotations": acting("Run the demo purchase"),
		}, route: func(a toolArgs) (string, string, error) {
			if a.Scheme == "proof402-escrow" {
				return http.MethodPost, "/x402/demo?scheme=proof402-escrow", nil
			}
			return http.MethodPost, "/x402/demo", nil
		}},
		{def: map[string]any{
			"name":        "get_simulation",
			"description": "GET /sim/latest.json. The latest market simulation: many simulated buyers and sellers, with settlement outcomes. SIMULATED data, not chain data.",
			"inputSchema": obj(map[string]any{}),
			"annotations": readOnly("Simulation results"),
		}, route: get("/sim/latest.json")},
		{def: map[string]any{
			"name":        "get_signing_keys",
			"description": "GET /.well-known/proof402-keys.json. The keys that sign every answer (secp256k1 as an Ethereum address, and ML-DSA-65), and how to verify the Proof402-Signature carried in each result's _meta.",
			"inputSchema": obj(map[string]any{}),
			"annotations": readOnly("Signing keys"),
		}, route: get("/.well-known/proof402-keys.json")},
	}
	if names := m.docNames(); len(names) > 0 {
		s = append(s, toolSpec{def: map[string]any{
			"name":        "read_doc",
			"description": "GET /docs/{name}.md. Proof402's documentation as Markdown. \"skill\" is a step-by-step guide for agents (buying over x402, verifying, selling); \"llms\" is the index of everything; \"integrate\" covers paying and selling; \"api\" the HTTP API; \"verify\" independent checks with cast.",
			"inputSchema": obj(map[string]any{"name": map[string]any{"type": "string", "enum": names}}, "name"),
			"annotations": readOnly("Read the docs"),
		}, route: func(a toolArgs) (string, string, error) {
			path := "/docs/" + a.Name + ".md"
			switch a.Name {
			case "skill":
				path = "/SKILL.md"
			case "llms":
				path = "/llms.txt"
			}
			if a.Name == "" || strings.ContainsAny(a.Name, "/.") || m.files[path] == nil {
				return "", "", fmt.Errorf("no document %q; available: %s", a.Name, strings.Join(m.docNames(), ", "))
			}
			return http.MethodGet, path, nil
		}})
	}
	return s
}

func (m *MCPServer) tools() []map[string]any {
	var out []map[string]any
	for _, s := range m.specs() {
		out = append(out, s.def)
	}
	return out
}

func (m *MCPServer) known(name string) bool {
	for _, t := range m.tools() {
		if t["name"] == name {
			return true
		}
	}
	return false
}

type mcpReqKey struct{}

// answer is one API response obtained in-process.
type answer struct {
	uri, sig string
	status   int
	body     []byte
	header   http.Header
}

// route calls the API in-process, as the MCP client's own request (same client IP for
// rate limits and the heist guard).
func (m *MCPServer) route(ctx context.Context, method, uri string, body []byte) answer {
	req := httptest.NewRequestWithContext(ctx, method, uri, bytes.NewReader(body))
	if orig, ok := ctx.Value(mcpReqKey{}).(*http.Request); ok {
		req.RemoteAddr = orig.RemoteAddr
		for _, h := range []string{"Fly-Client-IP", "X-Forwarded-For", "X-Real-IP"} {
			if v := orig.Header.Get(h); v != "" {
				req.Header.Set(h, v)
			}
		}
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	m.routes.ServeHTTP(rec, req)
	res := rec.Result()
	b, _ := io.ReadAll(res.Body)
	return answer{uri: uri, sig: res.Header.Get(signHeader), status: res.StatusCode, body: b, header: res.Header}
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
	var args toolArgs
	if len(raw) > 0 && string(raw) != "null" {
		if err := json.Unmarshal(raw, &args); err != nil {
			return toolResult(nil, fmt.Errorf("invalid arguments: %v", err))
		}
	}
	var spec *toolSpec
	for _, s := range m.specs() {
		if s.def["name"] == name {
			spec = &s
			break
		}
	}
	if spec == nil {
		return toolResult(nil, fmt.Errorf("unknown tool %s", name))
	}
	method, uri, err := spec.route(args)
	if err != nil {
		return toolResult(nil, err)
	}
	if name == "read_doc" { // the site's own files, as GET serves them
		return map[string]any{"content": []map[string]any{{"type": "text", "text": string(m.files[strings.SplitN(uri, "?", 2)[0]].raw)}}, "isError": false}
	}
	if m.routes == nil {
		return toolResult(nil, fmt.Errorf("%s is not available on this server", name))
	}
	var body []byte
	if name == "attempt_heist" {
		body, _ = json.Marshal(map[string]int64{"taskId": *args.TaskID})
	}
	answers := []answer{m.route(ctx, method, uri, body)}
	if spec.pair != nil && answers[0].status == 200 {
		answers = append(answers, m.route(ctx, http.MethodGet, spec.pair(args), nil))
	}
	return mcpResult(name, answers)
}

// mcpResult turns API answers into a tool result. Each answer is one text item holding
// the API's exact bytes, so its signature (in _meta) verifies against that text.
func mcpResult(name string, answers []answer) map[string]any {
	first := answers[0]
	if first.status >= 400 && !fallbackBody(first.body) && first.status != http.StatusPaymentRequired {
		msg := strings.TrimSpace(string(first.body))
		var e struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(first.body, &e) == nil && e.Error != "" {
			msg = e.Error
		}
		return map[string]any{"content": []map[string]any{{"type": "text", "text": fmt.Sprintf("%s (HTTP %d)", msg, first.status)}}, "isError": true}
	}
	var content []map[string]any
	var sigs []map[string]any
	structured := map[string]any{}
	for i, a := range answers {
		content = append(content, map[string]any{"type": "text", "text": string(a.body)})
		if a.sig != "" {
			sigs = append(sigs, map[string]any{"content_index": i, "uri": a.uri, "signature": a.sig})
		}
		var v any
		if json.Unmarshal(a.body, &v) == nil {
			key := "result"
			if i > 0 {
				key = "attempts"
			} else if len(answers) > 1 {
				key = "task"
			}
			structured[key] = v
		}
	}
	if first.status == http.StatusPaymentRequired {
		hdr := map[string]string{}
		for k, v := range first.header {
			lk := strings.ToLower(k)
			if strings.HasPrefix(lk, "x-payment") || strings.HasPrefix(lk, "x-proof402") || lk == "www-authenticate" {
				hdr[k] = strings.Join(v, ", ")
			}
		}
		structured["http_status"] = 402
		structured["payment_headers"] = hdr
	}
	res := map[string]any{"content": content, "isError": false}
	if len(structured) > 0 {
		if v, ok := structured["result"]; ok && len(structured) == 1 {
			if mm, ok := v.(map[string]any); ok {
				res["structuredContent"] = mm
			} else {
				res["structuredContent"] = structured
			}
		} else {
			res["structuredContent"] = structured
		}
	}
	if len(sigs) > 0 {
		res["_meta"] = map[string]any{"proof402/signatures": sigs}
	}
	return res
}

func fallbackBody(b []byte) bool {
	var v struct {
		Fallback bool `json:"fallback"`
	}
	return json.Unmarshal(b, &v) == nil && v.Fallback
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
		"task_id": t.TaskID, "state": t.State, "buyer": t.Buyer, "seller": t.Seller, "verifier": t.Verifier,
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
	escrow := common.HexToAddress(t.Escrow)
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
	if a.VerifierHex != "" {
		// Every other check passes for a task whose own verifier accepts anything.
		add("verifier is this deployment's ("+a.VerifierVersion+")", strings.EqualFold(p.Verifier.Hex(), a.VerifierHex),
			"policy.verifier "+p.Verifier.Hex()+", this deployment's "+a.VerifierHex)
	}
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
		"task_id": t.TaskID, "chain_id": a.ChainID, "escrow": t.Escrow,
		"passed": pass, "failed": fail, "all_passed": fail == 0, "checks": checks,
		"note": "Read through this server's RPC connection. To check without relying on Proof402 at all, run the cast commands in read_doc \"verify\", or press \"Check against the chain\" on https://proof402.isworking.dev/tasks/" + fmt.Sprint(t.TaskID) + ".",
	}
}
