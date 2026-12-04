package main

import (
	"bufio"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/andybalholm/brotli"
)

func TestHubNeverBlocksOnASlowClient(t *testing.T) {
	h := NewHub()
	c, _, ok := h.join("1.1.1.1") // joins, never reads
	if !ok {
		t.Fatal("join refused")
	}
	done := make(chan struct{})
	go func() {
		for i := 0; i < 10000; i++ {
			h.Publish(map[string]any{"n": i}, i == 3) // one change early, then quiet
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Publish blocked on a client that does not read")
	}
	ev := <-c.ch
	if ev.payload["n"] != 9999 {
		t.Errorf("mailbox holds %v, want the newest event", ev.payload["n"])
	}
	if !ev.changed {
		t.Error("a change skipped in the mailbox was lost: the client would never refetch")
	}
}

func TestHubCaps(t *testing.T) {
	h := NewHub()
	for i := 0; i < streamMaxPerIP; i++ {
		if _, _, ok := h.join("2.2.2.2"); !ok {
			t.Fatalf("join %d refused", i)
		}
	}
	if _, _, ok := h.join("2.2.2.2"); ok {
		t.Error("per-IP cap not enforced")
	}
	if _, _, ok := h.join("2.2.2.3"); !ok {
		t.Error("another IP refused")
	}
}

func readEvent(t *testing.T, sc *bufio.Scanner) (id string, data map[string]any) {
	t.Helper()
	for sc.Scan() {
		line := sc.Text()
		switch {
		case strings.HasPrefix(line, "id: "):
			id = strings.TrimPrefix(line, "id: ")
		case strings.HasPrefix(line, "data: "):
			if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &data); err != nil {
				t.Fatal(err)
			}
		case line == "" && data != nil:
			return
		}
	}
	t.Fatal("stream ended")
	return
}

func TestStreamEndToEnd(t *testing.T) {
	h := NewHub()
	h.Publish(map[string]any{"latest_block": 1}, true)
	h.Publish(map[string]any{"latest_block": 2}, false)
	srv := httptest.NewServer(h)
	defer srv.Close()

	open := func(lastID string) (*bufio.Scanner, func()) {
		ctx, cancel := context.WithCancel(context.Background())
		req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL, nil)
		if lastID != "" {
			req.Header.Set("Last-Event-ID", lastID)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
			t.Fatalf("content-type %q", ct)
		}
		return bufio.NewScanner(res.Body), func() { cancel(); res.Body.Close() }
	}

	sc, closeFn := open("")
	id, ev := readEvent(t, sc) // immediate catch-up with the current state
	if ev["latest_block"] != float64(2) || id != "2" {
		t.Fatalf("catch-up event %s %v", id, ev)
	}
	h.Publish(map[string]any{"latest_block": 3}, true)
	if _, ev = readEvent(t, sc); ev["changed"] != true || ev["latest_block"] != float64(3) {
		t.Fatalf("live event %v", ev)
	}
	closeFn()

	// A client that reconnects after missing change #3 is told to refetch.
	h.Publish(map[string]any{"latest_block": 4}, false)
	sc, closeFn = open("2")
	defer closeFn()
	if _, ev = readEvent(t, sc); ev["changed"] != true {
		t.Error("reconnect after a missed change did not report changed")
	}
	deadline := time.Now().Add(time.Second)
	for h.Clients() != 1 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if n := h.Clients(); n != 1 {
		t.Errorf("closed stream not released: %d clients", n)
	}
}

func TestJSONRevalidatesAndCompresses(t *testing.T) {
	big := map[string]any{"tasks": strings.Repeat("x", 4000)}
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/v1/tasks", nil)
	r.Header.Set("Accept-Encoding", "gzip, br")
	writeJSONCached(w, r, big)
	if w.Header().Get("Content-Encoding") != "gzip" {
		t.Fatal("large JSON not gzipped")
	}
	zr, _ := gzip.NewReader(w.Body)
	if b, _ := io.ReadAll(zr); !strings.Contains(string(b), `"tasks"`) {
		t.Fatal("gzip body unreadable")
	}
	tag := w.Header().Get("ETag")
	w2 := httptest.NewRecorder()
	r2 := httptest.NewRequest("GET", "/v1/tasks", nil)
	r2.Header.Set("If-None-Match", tag)
	writeJSONCached(w2, r2, big)
	if w2.Code != 304 || w2.Body.Len() != 0 {
		t.Errorf("unchanged body: %d with %d bytes, want 304 empty", w2.Code, w2.Body.Len())
	}
}

func TestSPAServesCompressedFromMemory(t *testing.T) {
	dir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(dir, "assets"), 0o755)
	js := strings.Repeat("console.log('proof402');\n", 400)
	_ = os.WriteFile(filepath.Join(dir, "assets", "app-abc.js"), []byte(js), 0o600)
	_ = os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html><title>x</title>"), 0o600)
	files := precompressed{}
	precompress(files, dir, "/")
	h := spa(files)

	get := func(p, enc string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", p, nil)
		if enc != "" {
			r.Header.Set("Accept-Encoding", enc)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	w := get("/assets/app-abc.js", "gzip, deflate, br")
	if w.Header().Get("Content-Encoding") != "br" || !strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("asset: enc=%q cache=%q", w.Header().Get("Content-Encoding"), w.Header().Get("Cache-Control"))
	}
	if b, _ := io.ReadAll(brotli.NewReader(w.Body)); string(b) != js {
		t.Fatal("brotli body differs from the file")
	}
	if w.Body.Len() > len(js)/5 {
		t.Errorf("brotli %d bytes for %d raw", w.Body.Len(), len(js))
	}
	if get("/assets/app-abc.js", "").Header().Get("Content-Encoding") != "" {
		t.Error("compressed body sent to a client that did not accept it")
	}
	if get("/assets/old-123.js", "br").Code != 404 {
		t.Error("missing hashed chunk must 404, not fall back to index.html")
	}
	if w := get("/deep/link", ""); w.Code != 200 || !strings.Contains(w.Body.String(), "<title>x</title>") {
		t.Error("deep link did not fall back to index.html")
	}
}
