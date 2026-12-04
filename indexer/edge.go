package main

// The public edge: every request passes through here before any handler.
//
//   - Method allow-list: GET/HEAD everywhere; POST only where a POST exists.
//   - Per-IP token buckets, separate for the API, the x402 proxy and static files,
//     with bounded memory (an attacker cycling addresses cannot grow the map).
//   - Bounded request bodies.
//   - Security headers on every response. HTML gets a strict CSP built at startup:
//     scripts only from this origin plus the exact SHA-256 of each inline script in
//     index.html, no inline style elements, Trusted Types required (the page can never
//     turn a string into HTML or script), no framing, connections only to this origin
//     and the named public RPCs. Violations are reported to /v1/csp-report.
//   - CORS only on the machine-readable API and the x402 seller, which agents call
//     from other origins; the console's own files are same-origin only.

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Hosts the browser may call: public RPCs (ENS reads, in-browser verification) and
// the Basenames CCIP-Read gateway that *.base.eth names resolve through (ENSIP-10/EIP-3668).
var browserRPCs = []string{
	"https://api.coinbase.com",
	"https://raw.githubusercontent.com", // in-browser verification anchors the escrow address to the public repo
	"https://ethereum-rpc.publicnode.com",
	"https://ethereum-sepolia-rpc.publicnode.com",
	"https://sepolia.base.org",
	"https://base-sepolia-rpc.publicnode.com",
}

const (
	maxBody       = 64 << 10 // POST bodies (heist, x402 payloads)
	maxReportBody = 8 << 10  // CSP reports
	maxBuckets    = 20000    // per limiter; bounds memory under address cycling
)

// ---------------------------------------------------------------- rate limiting

type bucket struct {
	tokens float64
	last   time.Time
}

// limiter is a per-key token bucket: `rate` tokens/second, up to `burst`.
type limiter struct {
	mu    sync.Mutex
	rate  float64
	burst float64
	m     map[string]*bucket
}

func newLimiter(rate, burst float64) *limiter {
	return &limiter{rate: rate, burst: burst, m: make(map[string]*bucket)}
}

// allow spends one token for key; when empty it returns the wait until the next token.
func (l *limiter) allow(key string, now time.Time) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	b, ok := l.m[key]
	if !ok {
		if len(l.m) >= maxBuckets {
			l.evict(now)
		}
		b = &bucket{tokens: l.burst, last: now}
		l.m[key] = b
	}
	b.tokens = math.Min(l.burst, b.tokens+now.Sub(b.last).Seconds()*l.rate)
	b.last = now
	if b.tokens >= 1 {
		b.tokens--
		return true, 0
	}
	return false, time.Duration((1 - b.tokens) / l.rate * float64(time.Second))
}

// evict drops buckets that have refilled (they hold no state worth keeping); if every
// bucket is still draining, it drops an arbitrary half so the map stays bounded.
func (l *limiter) evict(now time.Time) {
	for k, b := range l.m {
		if b.tokens+now.Sub(b.last).Seconds()*l.rate >= l.burst {
			delete(l.m, k)
		}
	}
	if len(l.m) < maxBuckets {
		return
	}
	n := 0
	for k := range l.m {
		if n++; n > maxBuckets/2 {
			break
		}
		delete(l.m, k)
	}
}

// clientIP is the address rate limits key on. On Fly the platform proxy sets
// Fly-Client-IP and overwrites any client-supplied value, so it is trusted there and
// only there; elsewhere the TCP peer is used. X-Forwarded-For and similar headers are
// never trusted: any client can write them. An IPv6 client is keyed by its /64, the
// smallest block a network hands one subscriber: keying on the full address would
// give each of its 2^64 addresses a fresh budget.
func clientIP(r *http.Request) string {
	host := ""
	if onFly {
		host = strings.TrimSpace(r.Header.Get("Fly-Client-IP"))
	}
	if host == "" {
		h, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			h = r.RemoteAddr
		}
		host = h
	}
	return rateKey(host)
}

func rateKey(host string) string {
	ip := net.ParseIP(host)
	if ip == nil || ip.To4() != nil {
		return host
	}
	return ip.Mask(net.CIDRMask(64, 128)).String() + "/64"
}

var onFly = os.Getenv("FLY_APP_NAME") != ""

// ---------------------------------------------------------------- the edge

type pathClass int

const (
	classStatic pathClass = iota
	classAPI
	classX402
)

func classify(p string) pathClass {
	switch {
	case strings.HasPrefix(p, "/v1/") || p == "/health" || p == "/mcp" || p == "/.well-known/proof402-keys.json":
		return classAPI
	case p == "/x402" || strings.HasPrefix(p, "/x402/"):
		return classX402
	}
	return classStatic
}

func postAllowed(p string) bool {
	return p == "/v1/heist" || p == "/v1/csp-report" || p == "/mcp" || p == "/x402" || strings.HasPrefix(p, "/x402/")
}

type Edge struct {
	htmlCSP string
	limits  map[pathClass]*limiter
	now     func() time.Time
}

// NewEdge builds the CSP from the inspector build in staticDir (empty: API only).
func NewEdge(staticDir string) *Edge {
	return &Edge{
		htmlCSP: buildCSP(inlineScriptHashes(staticDir)),
		limits: map[pathClass]*limiter{
			classAPI:    newLimiter(10, 60),  // the console polls a few endpoints every few seconds
			classX402:   newLimiter(0.5, 10), // paid calls; the seller adds its own cooldown and daily cap
			classStatic: newLimiter(30, 200), // a cold load fetches ~15 files
		},
		now: time.Now,
	}
}

var inlineScript = regexp.MustCompile(`(?s)<script>(.*?)</script>`)

// inlineScriptHashes returns 'sha256-…' sources for each inline <script> in index.html,
// so the CSP allows exactly those bytes and nothing else inline.
func inlineScriptHashes(staticDir string) []string {
	if staticDir == "" {
		return nil
	}
	html, err := os.ReadFile(filepath.Join(staticDir, "index.html"))
	if err != nil {
		log.Printf("[edge] no index.html in %s: inline scripts will be blocked", staticDir)
		return nil
	}
	var out []string
	for _, m := range inlineScript.FindAllSubmatch(html, -1) {
		sum := sha256.Sum256(m[1])
		out = append(out, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'")
	}
	return out
}

func buildCSP(scriptHashes []string) string {
	return strings.Join([]string{
		"default-src 'self'",
		"script-src 'self' " + strings.Join(scriptHashes, " "),
		"style-src 'self'",
		"style-src-attr 'unsafe-inline'", // React style={{…}} attributes (chart geometry); no <style> elements
		"img-src 'self' data:",
		"font-src 'self'",
		"connect-src 'self' " + strings.Join(browserRPCs, " "),
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self'",
		"frame-ancestors 'none'",
		"worker-src 'none'",
		"manifest-src 'self'",
		"upgrade-insecure-requests",
		"require-trusted-types-for 'script'",
		"trusted-types 'none'",
		"report-uri /v1/csp-report",
	}, "; ")
}

const apiCSP = "default-src 'none'; frame-ancestors 'none'"

func (e *Edge) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		class := classify(r.URL.Path)

		h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Permissions-Policy", "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), browsing-topics=()")
		// Wallet SDKs may open a popup that talks back to this page.
		h.Set("Cross-Origin-Opener-Policy", "same-origin-allow-popups")
		if class == classStatic {
			h.Set("Content-Security-Policy", e.htmlCSP)
			h.Set("Cross-Origin-Resource-Policy", "same-origin")
		} else {
			h.Set("Content-Security-Policy", apiCSP)
			h.Set("Cross-Origin-Resource-Policy", "cross-origin")
			h.Set("Access-Control-Allow-Origin", "*")
			h.Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "Content-Type, X-PAYMENT, X-PROOF402-SCHEMES, MCP-Protocol-Version, Mcp-Session-Id")
			h.Set("Access-Control-Expose-Headers", "X-PAYMENT-RESPONSE, Retry-After, Mcp-Session-Id, Proof402-Signature, ETag")
			h.Set("Access-Control-Max-Age", "600")
		}

		switch r.Method {
		case http.MethodGet, http.MethodHead:
		case http.MethodOptions:
			if class == classStatic {
				http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		case http.MethodPost:
			if !postAllowed(r.URL.Path) {
				h.Set("Allow", "GET, HEAD")
				http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
				return
			}
			limit := int64(maxBody)
			if r.URL.Path == "/v1/csp-report" {
				limit = maxReportBody
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		default:
			h.Set("Allow", "GET, HEAD, POST, OPTIONS")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		if ok, wait := e.limits[class].allow(clientIP(r), e.now()); !ok {
			secs := int(math.Ceil(wait.Seconds()))
			h.Set("Retry-After", fmt.Sprint(secs))
			writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "rate limited", "retry_after_sec": secs})
			return
		}
		next.ServeHTTP(w, r)
	})
}

// handleCSPReport logs browser-reported CSP violations, one bounded line each:
// which directive, what was blocked, on which page.
func handleCSPReport(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var rep struct {
		R struct {
			Doc       string `json:"document-uri"`
			Directive string `json:"effective-directive"`
			Blocked   string `json:"blocked-uri"`
			Sample    string `json:"script-sample"`
		} `json:"csp-report"`
	}
	b, _ := io.ReadAll(io.LimitReader(r.Body, maxReportBody))
	if json.Unmarshal(b, &rep) != nil || rep.R.Directive == "" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	clip := func(s string, n int) string {
		if len(s) > n {
			return s[:n] + "…"
		}
		return s
	}
	// Every field is the client's text: quoted, so it cannot start a new log line.
	log.Printf("[csp] %q blocked %q on %q %q", clip(rep.R.Directive, 40), clip(rep.R.Blocked, 200), clip(rep.R.Doc, 120), clip(rep.R.Sample, 80))
	w.WriteHeader(http.StatusNoContent)
}

// newServer applies connection-level limits. No WriteTimeout: /v1/stream is a
// long-lived event stream; slow-client defences are on the read side, and JSON
// handlers are wrapped in their own deadlines.
func newServer(addr string, h http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           h,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       20 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
}
