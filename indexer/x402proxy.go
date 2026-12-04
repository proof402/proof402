package main

import (
	"net/http"
	"net/http/httputil"
	"net/url"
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
