package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"
)

type APIServer struct {
	Store           *Store
	Ingestor        *Ingestor
	ChainID         int64
	EscrowHex       string
	PreviousEscrows []string // earlier escrows on this chain, still indexed: their tasks stay readable
	VerifierVersion string
	VerifierHex     string // this deployment's verifier; tasks naming another are not vouched for
	Explorer        string
	Heist           *HeistServer
	Guard           *HeistGuard // nil = unguarded (local dev)
	StaticDir       string      // inspector build to serve (public deploy); empty = API only
	SimDir          string      // simulator output served under /sim/ (SIMULATED data only)
	X402Upstream    string      // x402 seller (agent loop app) proxied under /x402; empty = off
	Hub             *Hub        // live push (/v1/stream); nil = off
	Agents          *Agents     // ERC-8004 registry + name checks (/v1/agents); nil = off
	Signer          *Signer     // signs JSON answers; nil = unsigned (tests, local dev)
}

// answerSigner signs every writeJSONCached answer when set (see sign.go).
var answerSigner *Signer

func (a *APIServer) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", a.handleHealth)
	mux.HandleFunc("/v1/tasks", a.handleTasks)
	mux.HandleFunc("/v1/tasks/", a.handleTaskSubroutes)
	mux.HandleFunc("/v1/stats", a.handleStats)
	mux.HandleFunc("/v1/agents", a.handleAgents)
	mux.HandleFunc("/v1/agents/", a.handleAgents)
	answerSigner = a.Signer
	mux.HandleFunc("/.well-known/proof402-keys.json", func(w http.ResponseWriter, r *http.Request) {
		if a.Signer == nil {
			writeErr(w, 404, "this server does not sign its answers")
			return
		}
		writeJSONCached(w, r, a.Signer.KeysDocument())
	})
	mux.HandleFunc("/v1/csp-report", handleCSPReport)
	if a.Hub != nil {
		mux.Handle("/v1/stream", a.Hub)
	}
	if a.Heist != nil {
		if a.Guard != nil {
			mux.HandleFunc("/v1/heist", guardedHeist(a.Heist, a.Guard))
		} else {
			mux.HandleFunc("/v1/heist", a.Heist.handleHeist)
		}
	}
	files := precompressed{}
	precompress(files, a.StaticDir, "/")
	if a.Agents != nil {
		a.Agents.Files = files
	}
	precompress(files, a.SimDir, "/sim/")
	if a.SimDir != "" {
		mux.Handle("/sim/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			f, ok := files[path.Clean(r.URL.Path)]
			if !ok {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Cache-Control", "no-cache")
			f.serve(w, r)
		}))
	}
	// The seller holds agent keys, so it runs in the private loop app; this public
	// machine only forwards /x402 to it over the private network. Without one, /x402
	// answers 404 in JSON rather than falling through to the site.
	var x402 http.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeErr(w, 404, "no x402 seller is configured on this server")
	})
	if a.X402Upstream != "" {
		if p, err := x402Proxy(a.X402Upstream); err == nil {
			x402 = p
		} else {
			fmt.Printf("proof402-indexer: x402 proxy disabled: %v\n", err)
		}
	}
	mux.Handle("/x402", x402)
	mux.Handle("/x402/", demoBudget(x402, newLimiter(demoPerIPDay/86400.0, demoPerIPDay)))
	mcp := &MCPServer{api: a, files: files}
	mux.Handle("/mcp", mcp)
	if a.StaticDir != "" {
		mux.Handle("/", spa(files))
	}
	h := NewEdge(a.StaticDir).Wrap(mux)
	// Tool calls go through the edge too, as the caller's own requests: each spends a
	// token from the caller's bucket, so a 16-call batch costs 16 calls, not one.
	mcp.routes = h
	return h
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// findTask looks a task id up in the current escrow, then in each earlier one. A successor
// escrow numbers its tasks after its predecessor's, so an id belongs to one escrow.
func (a *APIServer) findTask(chainID, taskID int64) (*Task, error) {
	for _, esc := range append([]string{a.EscrowHex}, a.PreviousEscrows...) {
		t, err := a.Store.GetTask(chainID, esc, taskID)
		if err != nil || t != nil {
			return t, err
		}
	}
	return nil, nil
}

func (a *APIServer) previousEscrows() []string {
	if a.PreviousEscrows == nil {
		return []string{}
	}
	return a.PreviousEscrows
}

func (a *APIServer) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSONCached(w, r, a.healthPayload())
}

// healthPayload is the indexer's state, shared by /health and every /v1/stream event.
func (a *APIServer) healthPayload() map[string]any {
	st := a.Ingestor.Snapshot()
	_, cursorHash, _ := a.Store.Cursor(a.ChainID, a.EscrowHex)

	behind := int64(0)
	if st.Head >= st.Cursor {
		behind = int64(st.Head - st.Cursor)
	}

	now := time.Now()
	var pollAgeMS, cursorAgeMS int64 = -1, -1
	if !st.PolledAt.IsZero() {
		pollAgeMS = now.Sub(st.PolledAt).Milliseconds()
	}
	if !st.AdvancedAt.IsZero() {
		cursorAgeMS = now.Sub(st.AdvancedAt).Milliseconds()
	}

	// "Stale" must mean something actionable: the view is old, or the cursor is
	// wedged. Being a few blocks behind right after a poll is normal — Base
	// produces a block every 2s and this polls every 4s. Chasing a large gap is
	// also fine as long as the cursor keeps moving (the range fetch is chunked).
	caughtUp := behind <= 3
	makingProgress := cursorAgeMS >= 0 && cursorAgeMS < 60_000
	stale := pollAgeMS < 0 || pollAgeMS > 30_000 || (!caughtUp && !makingProgress)

	return map[string]any{
		"ok":               true,
		"chain_id":         a.ChainID,
		"escrow":           a.EscrowHex,
		"previous_escrows": a.previousEscrows(),
		"latest_block":     st.Head,
		"cursor_block":     st.Cursor,
		"cursor_hash":      cursorHash,
		"blocks_behind":    behind,
		"stale":            stale,
		"last_poll_age_ms": pollAgeMS,
		"cursor_age_ms":    cursorAgeMS,
		"verifier":         a.VerifierHex,
		"verifier_version": a.VerifierVersion,
	}
}

// unrecognizedVerifier is the receipt's verifier_version for a task that names a verifier
// other than this deployment's.
const unrecognizedVerifier = "unrecognized: not this deployment's verifier"

// verifierVersionOf names what judged t's proofs. The escrow accepts any verifier its
// buyer names, including one that passes everything, so this deployment's version is
// stated only for tasks that name this deployment's verifier.
func (a *APIServer) verifierVersionOf(t *Task) string {
	if a.VerifierHex != "" && strings.EqualFold(t.Verifier, a.VerifierHex) {
		return a.VerifierVersion
	}
	return unrecognizedVerifier
}

// handleTasks lists tasks. With no filter it returns every task in id order (the site's
// view); with ?state=, ?address= or ?limit= it returns the matching tasks newest first,
// like the MCP list_tasks tool.
func (a *APIServer) handleTasks(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	state, addr, limitS := q.Get("state"), q.Get("address"), q.Get("limit")
	if state == "" && addr == "" && limitS == "" {
		tasks, err := a.Store.ListTasks(a.ChainID)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		if tasks == nil {
			tasks = []Task{}
		}
		writeJSONCached(w, r, map[string]any{"tasks": tasks, "count": len(tasks)})
		return
	}
	limit := 0
	if limitS != "" {
		n, err := strconv.Atoi(limitS)
		if err != nil || n < 1 {
			writeErr(w, 400, "limit must be a positive integer")
			return
		}
		limit = n
	}
	res, err := a.FilterTasks(state, addr, limit)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSONCached(w, r, res)
}

var taskStates = map[string]bool{"Open": true, "Captured": true, "Reclaimed": true, "Voided": true}

// FilterTasks is the filtered listing shared by GET /v1/tasks?… and MCP list_tasks.
// limit 0 means 20; the most is 100.
func (a *APIServer) FilterTasks(state, address string, limit int) (map[string]any, error) {
	if state != "" && !taskStates[state] {
		return nil, fmt.Errorf("state must be one of Open, Captured, Reclaimed, Voided")
	}
	if address != "" && !isHexAddress(address) {
		return nil, fmt.Errorf("address must be 0x followed by 40 hex characters")
	}
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	tasks, err := a.Store.ListTasks(a.ChainID)
	if err != nil {
		return nil, err
	}
	addr := strings.ToLower(address)
	out := []map[string]any{}
	total := 0
	for i := len(tasks) - 1; i >= 0; i-- {
		t := tasks[i]
		if state != "" && t.State != state {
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
	return map[string]any{"tasks": out, "returned": len(out), "matching": total}, nil
}

func isHexAddress(s string) bool {
	if len(s) != 42 || !strings.HasPrefix(s, "0x") && !strings.HasPrefix(s, "0X") {
		return false
	}
	for _, c := range s[2:] {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return false
		}
	}
	return true
}

func (a *APIServer) handleTaskSubroutes(w http.ResponseWriter, r *http.Request) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/") // v1 tasks {chain} {id} [sub]
	if len(parts) < 4 {
		writeErr(w, 404, "expected /v1/tasks/{chainId}/{taskId}[/attempts|/receipt|/check]")
		return
	}
	chainID, err := strconv.ParseInt(parts[2], 10, 64)
	if err != nil {
		writeErr(w, 400, "bad chainId")
		return
	}
	taskID, err := strconv.ParseInt(parts[3], 10, 64)
	if err != nil {
		writeErr(w, 400, "bad taskId")
		return
	}
	task, err := a.findTask(chainID, taskID)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	if task == nil {
		writeErr(w, 404, fmt.Sprintf("task %d not found on chain %d", taskID, chainID))
		return
	}
	sub := ""
	if len(parts) >= 5 {
		sub = parts[4]
	}
	switch sub {
	case "":
		writeJSONCached(w, r, task)
	case "attempts":
		attempts, err := a.Store.ListAttempts(chainID, task.Escrow, taskID)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		if attempts == nil {
			attempts = []Attempt{}
		}
		writeJSONCached(w, r, map[string]any{"task_id": taskID, "attempts": attempts, "count": len(attempts)})
	case "receipt":
		attempts, err := a.Store.ListAttempts(chainID, task.Escrow, taskID)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		rc, err := BuildReceipt(task, attempts, a.verifierVersionOf(task), a.Explorer)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSONCached(w, r, rc)
	case "check":
		res, err := a.checkOnchain(r.Context(), task)
		if err != nil {
			writeErr(w, 502, err.Error())
			return
		}
		writeJSONCached(w, r, res)
	default:
		writeErr(w, 404, "unknown subresource "+sub)
	}
}

func (a *APIServer) handleStats(w http.ResponseWriter, r *http.Request) {
	st, err := a.Store.Stats(a.ChainID)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	st.ByState = orEmpty(st.ByState)
	writeJSONCached(w, r, st)
}

func orEmpty(m map[string]int64) map[string]int64 {
	if m == nil {
		return map[string]int64{}
	}
	return m
}

func serve(addr string, handler http.Handler) {
	log.Printf("[api] listening on %s", addr)
	if err := newServer(addr, handler).ListenAndServe(); err != nil {
		log.Printf("[api] server stopped: %v", err)
	}
}

// spa serves the built site from memory. A directory is served by its index.html
// (the docs are static pages: /docs/api → /docs/api/index.html); an unknown docs address
// gets the docs 404 page with a 404 status; any other unknown path gets the console,
// which routes its own pages (/tasks/76, /pay, …) and shows its own not-found page.
func spa(files precompressed) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := path.Clean("/" + r.URL.Path)
		if p == "/" {
			p = "/index.html"
		}
		f, ok := files[p]
		if !ok {
			f, ok = files[strings.TrimSuffix(p, "/")+"/index.html"]
		}
		if !ok && (p == "/docs" || strings.HasPrefix(p, "/docs/")) {
			if nf, found := files["/docs/404.html"]; found {
				w.Header().Set("Cache-Control", "no-cache")
				nf.serveNotFound(w, r)
				return
			}
		}
		if strings.HasPrefix(p, "/assets/") {
			if !ok {
				// A hashed chunk from an older build: a real 404 (never index.html),
				// so the page can detect it and reload onto the current build.
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			// index.html and other unhashed files: always revalidate, so a deploy
			// is picked up on the next load instead of pointing at deleted chunks.
			w.Header().Set("Cache-Control", "no-cache")
		}
		if !ok {
			if f, ok = files["/index.html"]; !ok {
				http.NotFound(w, r)
				return
			}
		}
		f.serve(w, r)
	})
}
