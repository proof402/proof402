package main

import (
	"fmt"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"time"
)

// x402Proxy forwards /x402/* to the agent-loop app. The upstream response's
// CORS headers are dropped in favour of this server's own middleware.
func x402Proxy(upstream string) (http.Handler, error) {
	u, err := url.Parse(upstream)
	if err != nil {
		return nil, err
	}
	p := httputil.NewSingleHostReverseProxy(u)
	p.Transport = &http.Transport{ResponseHeaderTimeout: 90 * time.Second, IdleConnTimeout: 60 * time.Second}
	p.ModifyResponse = func(r *http.Response) error {
		r.Header.Del("Access-Control-Allow-Origin")
		return nil
	}
	p.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": "x402 seller unreachable", "fallback": true})
	}
	return p, nil
}

// demoPerIPDay is how many live demo purchases one visitor may start per day. The
// seller's own limits are global (a cooldown and a daily cap), so without this one
// visitor could use the whole day's live purchases.
const demoPerIPDay = 10

// demoBudget charges POST /x402/demo against a per-visitor daily budget; a refusal has
// the seller's own shape (fallback: true), so the page shows a recorded purchase.
func demoBudget(next http.Handler, l *limiter) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path == "/x402/demo" {
			if ok, wait := l.allow(clientIP(r), time.Now()); !ok {
				secs := int(wait.Seconds()) + 1
				w.Header().Set("Retry-After", strconv.Itoa(secs))
				writeJSON(w, http.StatusTooManyRequests, map[string]any{"verdict": "rate_limited", "fallback": true, "retryAfterSec": secs,
					"reason": fmt.Sprintf("%d live purchases per visitor per day — showing a recorded one", demoPerIPDay)})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
