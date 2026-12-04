package main

// Live push: GET /v1/stream is a Server-Sent Events stream of indexer state.
//
// Each event carries the same payload as /health plus "changed": true when the poll
// applied new escrow or verifier events (or rolled some back). Clients update their
// status line from the event itself and refetch tasks/stats only on "changed", so an
// idle console costs one open connection instead of three requests every few seconds.
//
// Robustness:
//   - Ingestion never waits on a client: each client has a one-slot mailbox that
//     keeps only the newest event (older undelivered ones are dropped; events are
//     full snapshots, so nothing is lost by skipping one). A dropped "changed" flag
//     is carried forward so a slow client still refetches.
//   - Every write has its own deadline; a client that stops reading is disconnected.
//   - Connections are capped per IP and in total, so streams cannot exhaust the box.
//   - A comment heartbeat keeps proxies from closing a quiet stream, and "retry"
//     tells browsers how soon to reconnect. Event ids let a reconnecting client
//     learn it missed a change (Last-Event-ID older than the newest change).

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"sync"
	"time"
)

const (
	streamMaxTotal  = 400
	streamMaxPerIP  = 6
	streamHeartbeat = 15 * time.Second
	streamWriteWait = 10 * time.Second
)

type streamEvent struct {
	id      uint64
	payload map[string]any
	changed bool
}

type streamClient struct {
	ch chan streamEvent // capacity 1: newest event only
	ip string
}

type Hub struct {
	mu          sync.Mutex
	clients     map[*streamClient]struct{}
	perIP       map[string]int
	seq         uint64
	last        *streamEvent
	lastChanged uint64 // id of the newest event with changed=true
}

func NewHub() *Hub {
	return &Hub{clients: map[*streamClient]struct{}{}, perIP: map[string]int{}}
}

// Publish fans an event out without ever blocking the caller.
func (h *Hub) Publish(payload map[string]any, changed bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.seq++
	ev := streamEvent{id: h.seq, payload: payload, changed: changed}
	if changed {
		h.lastChanged = ev.id
	}
	h.last = &ev
	for c := range h.clients {
		deliver(c.ch, ev)
	}
}

// deliver replaces any undelivered event in the mailbox with ev, carrying its
// changed flag forward so a client that skips events still refetches.
func deliver(ch chan streamEvent, ev streamEvent) {
	select {
	case old := <-ch:
		ev.changed = ev.changed || old.changed
	default:
	}
	select {
	case ch <- ev:
	default: // cannot happen with a single publisher holding h.mu; never block
	}
}

func (h *Hub) join(ip string) (*streamClient, *streamEvent, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.clients) >= streamMaxTotal || h.perIP[ip] >= streamMaxPerIP {
		return nil, nil, false
	}
	c := &streamClient{ch: make(chan streamEvent, 1), ip: ip}
	h.clients[c] = struct{}{}
	h.perIP[ip]++
	return c, h.last, true
}

func (h *Hub) leave(c *streamClient) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := h.clients[c]; !ok {
		return
	}
	delete(h.clients, c)
	if h.perIP[c.ip]--; h.perIP[c.ip] <= 0 {
		delete(h.perIP, c.ip)
	}
}

func (h *Hub) lastChangeID() uint64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.lastChanged
}

// Clients reports the number of open streams (for /health and tests).
func (h *Hub) Clients() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	c, last, ok := h.join(clientIP(r))
	if !ok {
		w.Header().Set("Retry-After", "30")
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error": "too many live streams; poll /health instead", "fallback": true})
		return
	}
	defer h.leave(c)

	rc := http.NewResponseController(w)
	hd := w.Header()
	hd.Set("Content-Type", "text/event-stream")
	hd.Set("Cache-Control", "no-cache, no-transform")
	hd.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	write := func(s string) bool {
		_ = rc.SetWriteDeadline(time.Now().Add(streamWriteWait))
		if _, err := fmt.Fprint(w, s); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	send := func(ev streamEvent) bool {
		body := map[string]any{"changed": ev.changed}
		for k, v := range ev.payload {
			body[k] = v
		}
		b, err := json.Marshal(body)
		if err != nil {
			return false
		}
		return write(fmt.Sprintf("id: %d\nevent: state\ndata: %s\n\n", ev.id, b))
	}

	if !write("retry: 3000\n\n") {
		return
	}
	// Catch the client up at once. A reconnect that missed a change is told so.
	if last != nil {
		ev := *last
		if seen, err := strconv.ParseUint(r.Header.Get("Last-Event-ID"), 10, 64); err == nil && seen < h.lastChangeID() {
			ev.changed = true
		}
		if !send(ev) {
			return
		}
	}

	beat := time.NewTicker(streamHeartbeat)
	defer beat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case ev := <-c.ch:
			if !send(ev) {
				return
			}
		case <-beat.C:
			if !write(": keep-alive\n\n") {
				return
			}
		}
	}
}
