package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
)

// go test -run '^$' -bench . -benchmem
func benchRoute(b *testing.B, h http.Handler, path string, hdr map[string]string) {
	b.ReportAllocs()
	for i := 0; b.Loop(); i++ {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.RemoteAddr = fmt.Sprintf("10.%d.%d.%d:1", i>>16&255, i>>8&255, i&255) // past the per-IP edge limit
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != 200 && rec.Code != 304 {
			b.Fatalf("%s: %d", path, rec.Code)
		}
	}
}

func BenchmarkRoutes(b *testing.B) {
	_, h := testAPI(b)
	for _, p := range []string{"/health", "/v1/stats", "/v1/tasks", "/v1/tasks?state=Captured", "/v1/tasks/84532/2", "/v1/tasks/84532/2/receipt"} {
		b.Run(p, func(b *testing.B) { benchRoute(b, h, p, nil) })
		b.Run(p+" gzip", func(b *testing.B) { benchRoute(b, h, p, map[string]string{"Accept-Encoding": "gzip"}) })
	}
}

// Signing cost on a cache miss (every answer distinct) and a hit.
func BenchmarkSign(b *testing.B) {
	s, _ := NewSigner(testSeed)
	body := []byte(`{"task_id":2,"state":"Captured","payout":"99000"}`)
	b.Run("miss", func(b *testing.B) {
		for i := 0; b.Loop(); i++ {
			_, _ = s.Sign("/v1/tasks/84532/"+strconv.Itoa(i), body)
		}
	})
	b.Run("hit", func(b *testing.B) {
		for b.Loop() {
			_, _ = s.Sign("/v1/tasks/84532/2", body)
		}
	})
	sig, _ := s.Sign("/x", body)
	b.Run("verify", func(b *testing.B) {
		for b.Loop() {
			_ = VerifyAnswer(s.Address, s.MLPub, sig, "/x", body)
		}
	})
}
