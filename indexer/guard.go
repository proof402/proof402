package main

// Public-deployment guard for the heist endpoint.
//
// The heist is safe by construction (see heist.go): the evidence is a fixed,
// known-invalid composition and a capture can only ever pay the policy's
// recorded seller. What a public endpoint still has to protect is the demo
// attacker's GAS: every click is a real transaction. The guard:
//
//   - serializes submissions (one signer, one nonce sequence — concurrent
//     clicks would otherwise race on the attacker's nonce);
//   - limits each client IP (cooldown between attempts + hourly cap);
//   - caps attempts per UTC day across all clients;
//   - refuses when the attacker's ETH balance falls below a gas floor.
//
// Every refusal is a JSON body with `fallback: true`, which tells the UI to
// show the recorded heist instead of an error.

import (
	"context"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type HeistGuard struct {
	Cooldown  time.Duration // minimum gap between one IP's attempts
	PerIPHour int           // attempts per IP per rolling hour
	DailyCap  int           // attempts per UTC day, all clients
	GasFloor  *big.Int      // attacker balance (wei) below which we refuse

	submit sync.Mutex // held for the whole submission: one nonce sequence

	mu    sync.Mutex
	perIP map[string][]time.Time
	day   string
	dayN  int
}

func NewHeistGuard(cooldown time.Duration, perIPHour, dailyCap int, gasFloor *big.Int) *HeistGuard {
	return &HeistGuard{
		Cooldown: cooldown, PerIPHour: perIPHour, DailyCap: dailyCap, GasFloor: gasFloor,
		perIP: map[string][]time.Time{},
	}
}

// clientIP prefers the edge-provided address (Fly / Cloudflare), then the
// first X-Forwarded-For hop, then the socket peer.
func clientIP(r *http.Request) string {
	for _, h := range []string{"Fly-Client-IP", "CF-Connecting-IP"} {
		if v := strings.TrimSpace(r.Header.Get(h)); v != "" {
			return v
		}
	}
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

type guardRefusal struct {
	Verdict    string `json:"verdict"` // "rate_limited" | "daily_cap" | "out_of_gas"
	Reason     string `json:"reason"`
	RetryAfter int    `json:"retryAfterSec,omitempty"`
	Fallback   bool   `json:"fallback"`
}

// admit records an attempt for ip if allowed; otherwise returns the refusal.
func (g *HeistGuard) admit(ip string, now time.Time) *guardRefusal {
	g.mu.Lock()
	defer g.mu.Unlock()

	today := now.UTC().Format("2006-01-02")
	if g.day != today {
		g.day, g.dayN = today, 0
	}
	if g.DailyCap > 0 && g.dayN >= g.DailyCap {
		return &guardRefusal{Verdict: "daily_cap", Fallback: true,
			Reason: fmt.Sprintf("today's %d live attempts are used up — showing a recorded attempt", g.DailyCap)}
	}

	// keep only the last hour for this IP
	recent := g.perIP[ip][:0]
	for _, t := range g.perIP[ip] {
		if now.Sub(t) < time.Hour {
			recent = append(recent, t)
		}
	}
	g.perIP[ip] = recent
	if n := len(recent); n > 0 {
		if wait := g.Cooldown - now.Sub(recent[n-1]); wait > 0 {
			return &guardRefusal{Verdict: "rate_limited", Fallback: true, RetryAfter: int(wait.Seconds()) + 1,
				Reason: "one attempt at a time — the last one is still fresh onchain"}
		}
		if g.PerIPHour > 0 && n >= g.PerIPHour {
			wait := time.Hour - now.Sub(recent[0])
			return &guardRefusal{Verdict: "rate_limited", Fallback: true, RetryAfter: int(wait.Seconds()) + 1,
				Reason: fmt.Sprintf("%d live attempts per hour per visitor", g.PerIPHour)}
		}
	}
	g.perIP[ip] = append(g.perIP[ip], now)
	g.dayN++
	return nil
}

// dailyLeft reports remaining attempts today (for the status endpoint).
func (g *HeistGuard) dailyLeft(now time.Time) int {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.day != now.UTC().Format("2006-01-02") {
		return g.DailyCap
	}
	return g.DailyCap - g.dayN
}

func (h *HeistServer) attackerGas(ctx context.Context) (*big.Int, error) {
	return h.Client.BalanceAt(ctx, h.AttackerAddr, nil)
}

// guardedHeist wraps HeistServer.handleHeist with the guard. GET returns the
// usual status plus the guard's state; POST is admitted, gas-checked, and
// serialized before it reaches the original handler.
func guardedHeist(h *HeistServer, g *HeistGuard) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
			defer cancel()
			bal, err := h.escrowTokenBalance(ctx)
			if err != nil {
				writeErr(w, 502, fmt.Sprintf("read balance: %v", err))
				return
			}
			gas, gerr := h.attackerGas(ctx)
			armed := gerr == nil && gas.Cmp(g.GasFloor) >= 0 && g.dailyLeft(time.Now()) > 0
			writeJSON(w, 200, map[string]any{
				"escrowBalance": weiToUSDC(bal),
				"attacker":      h.AttackerAddr.Hex(),
				"armed":         armed,
				"dailyLeft":     g.dailyLeft(time.Now()),
				"cooldownSec":   int(g.Cooldown.Seconds()),
			})
			return
		case http.MethodPost:
			if ref := g.admit(clientIP(r), time.Now()); ref != nil {
				if ref.RetryAfter > 0 {
					w.Header().Set("Retry-After", fmt.Sprint(ref.RetryAfter))
				}
				writeJSON(w, http.StatusTooManyRequests, ref)
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
			gas, err := h.attackerGas(ctx)
			cancel()
			if err != nil || gas.Cmp(g.GasFloor) < 0 {
				writeJSON(w, http.StatusServiceUnavailable, guardRefusal{Verdict: "out_of_gas", Fallback: true,
					Reason: "the demo attacker is out of gas — showing a recorded attempt"})
				return
			}
			g.submit.Lock()
			defer g.submit.Unlock()
			h.handleHeist(w, r)
		default:
			h.handleHeist(w, r) // 405 path
		}
	}
}
