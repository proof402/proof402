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
	VerifierVersion string
	Explorer        string
	Heist           *HeistServer
	Guard           *HeistGuard // nil = unguarded (local dev)
	StaticDir       string      // inspector build to serve (public deploy); empty = API only
	SimDir          string      // simulator output served under /sim/ (SIMULATED data only)
	X402Upstream    string      // x402 seller (agent loop app) proxied under /x402; empty = off
	Hub             *Hub        // live push (/v1/stream); nil = off
}

func (a *APIServer) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", a.handleHealth)
	mux.HandleFunc("/v1/tasks", a.handleTasks)
	mux.HandleFunc("/v1/tasks/", a.handleTaskSubroutes)
	mux.HandleFunc("/v1/stats", a.handleStats)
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
	if a.X402Upstream != "" {
		// The seller holds agent keys, so it runs in the private loop app; this
		// public machine only forwards /x402 to it over the private network.
		if p, err := x402Proxy(a.X402Upstream); err == nil {
			mux.Handle("/x402", p)
			mux.Handle("/x402/", p)
		} else {
			fmt.Printf("proof402-indexer: x402 proxy disabled: %v\n", err)
		}
	}
	mux.Handle("/mcp", &MCPServer{api: a, files: files})
	if a.StaticDir != "" {
		mux.Handle("/", spa(files))
	}
	return NewEdge(a.StaticDir).Wrap(mux)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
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
		"latest_block":     st.Head,
		"cursor_block":     st.Cursor,
		"cursor_hash":      cursorHash,
		"blocks_behind":    behind,
		"stale":            stale,
		"last_poll_age_ms": pollAgeMS,
		"cursor_age_ms":    cursorAgeMS,
		"verifier_version": a.VerifierVersion,
	}
}

func (a *APIServer) handleTasks(w http.ResponseWriter, r *http.Request) {
	tasks, err := a.Store.ListTasks(a.ChainID)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	if tasks == nil {
		tasks = []Task{}
	}
	writeJSONCached(w, r, map[string]any{"tasks": tasks, "count": len(tasks)})
}

func (a *APIServer) handleTaskSubroutes(w http.ResponseWriter, r *http.Request) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/") // v1 tasks {chain} {id} [sub]
	if len(parts) < 4 {
		writeErr(w, 404, "expected /v1/tasks/{chainId}/{taskId}[/attempts|/receipt]")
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
	task, err := a.Store.GetTask(chainID, a.EscrowHex, taskID)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	if task == nil {
		writeErr(w, 404, fmt.Sprintf("task %d not found on chain %d escrow %s", taskID, chainID, a.EscrowHex))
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
		attempts, err := a.Store.ListAttempts(chainID, a.EscrowHex, taskID)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		if attempts == nil {
			attempts = []Attempt{}
		}
		writeJSONCached(w, r, map[string]any{"task_id": taskID, "attempts": attempts, "count": len(attempts)})
	case "receipt":
		attempts, err := a.Store.ListAttempts(chainID, a.EscrowHex, taskID)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		rc, err := BuildReceipt(task, attempts, a.VerifierVersion, a.Explorer)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSONCached(w, r, rc)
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
