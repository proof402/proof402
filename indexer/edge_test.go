package main

import (
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

const testIndex = `<!doctype html><html><head><script>
  console.log("theme");
</script><script type="module" src="/assets/x.js"></script></head><body></body></html>`

func newTestEdge(t *testing.T) (*Edge, http.Handler) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte(testIndex), 0o600); err != nil {
		t.Fatal(err)
	}
	e := NewEdge(dir)
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })
	return e, e.Wrap(ok)
}

func do(h http.Handler, method, path, ip string, hdr map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(""))
	r.RemoteAddr = ip + ":5555"
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestEdgeCSPAllowsExactlyTheInlineScript(t *testing.T) {
	_, h := newTestEdge(t)
	csp := do(h, "GET", "/", "1.1.1.1", nil).Header().Get("Content-Security-Policy")
	sum := sha256.Sum256([]byte("\n  console.log(\"theme\");\n"))
	want := "'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'"
	for _, s := range []string{want, "require-trusted-types-for 'script'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'"} {
		if !strings.Contains(csp, s) {
			t.Errorf("CSP missing %s\n%s", s, csp)
		}
	}
	if strings.Contains(csp, "unsafe-eval") || strings.Contains(csp, "script-src 'self' 'unsafe-inline'") {
		t.Errorf("CSP allows arbitrary script: %s", csp)
	}
}

func TestEdgeCORSOnlyOnMachineEndpoints(t *testing.T) {
	_, h := newTestEdge(t)
	if v := do(h, "GET", "/", "1.1.1.1", nil).Header().Get("Access-Control-Allow-Origin"); v != "" {
		t.Errorf("static page sent CORS %q", v)
	}
	for _, p := range []string{"/v1/tasks", "/health", "/x402/audit"} {
		w := do(h, "GET", p, "1.1.1.2", nil)
		if w.Header().Get("Access-Control-Allow-Origin") != "*" {
			t.Errorf("%s: no CORS", p)
		}
		if w.Header().Get("Content-Security-Policy") != apiCSP {
			t.Errorf("%s: API responses get the locked-down CSP", p)
		}
	}
	for _, hd := range []string{"Strict-Transport-Security", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "Cross-Origin-Opener-Policy"} {
		if do(h, "GET", "/", "1.1.1.3", nil).Header().Get(hd) == "" {
			t.Errorf("missing %s", hd)
		}
	}
}

func TestEdgeMethods(t *testing.T) {
	_, h := newTestEdge(t)
	cases := []struct {
		method, path string
		want         int
	}{
		{"POST", "/", 405},
		{"POST", "/v1/tasks", 405},
		{"DELETE", "/v1/heist", 405},
		{"PUT", "/x402/audit", 405},
		{"POST", "/v1/heist", 200},
		{"POST", "/x402/demo", 200},
		{"OPTIONS", "/v1/tasks", 204},
		{"OPTIONS", "/", 405},
	}
	for i, c := range cases {
		if got := do(h, c.method, c.path, "2.2.2."+string(rune('0'+i)), nil).Code; got != c.want {
			t.Errorf("%s %s = %d, want %d", c.method, c.path, got, c.want)
		}
	}
}

func TestEdgeRateLimitPerIP(t *testing.T) {
	e, h := newTestEdge(t)
	now := time.Unix(1_700_000_000, 0)
	e.now = func() time.Time { return now }
	n := 0
	for do(h, "GET", "/v1/stats", "3.3.3.3", nil).Code == 200 {
		if n++; n > 1000 {
			t.Fatal("never limited")
		}
	}
	if n != 60 {
		t.Errorf("burst = %d, want 60", n)
	}
	w := do(h, "GET", "/v1/stats", "3.3.3.3", nil)
	if w.Code != 429 || w.Header().Get("Retry-After") == "" {
		t.Errorf("want 429 with Retry-After, got %d", w.Code)
	}
	if do(h, "GET", "/v1/stats", "4.4.4.4", nil).Code != 200 {
		t.Error("another address was limited")
	}
	// Static files have their own budget: an API flood does not block the page.
	if do(h, "GET", "/", "3.3.3.3", nil).Code != 200 {
		t.Error("static blocked by API budget")
	}
	now = now.Add(time.Second)
	if do(h, "GET", "/v1/stats", "3.3.3.3", nil).Code != 200 {
		t.Error("tokens did not refill")
	}
}

func TestEdgeIgnoresForgedClientHeaders(t *testing.T) {
	e, h := newTestEdge(t)
	e.now = func() time.Time { return time.Unix(1_700_000_000, 0) }
	// Rotating X-Forwarded-For / CF-Connecting-IP must not mint fresh budgets.
	limited := false
	for i := 0; i < 200; i++ {
		fake := "10.0." + string(rune('0'+i%10)) + "." + string(rune('0'+i/10%10))
		if do(h, "GET", "/v1/stats", "5.5.5.5", map[string]string{"X-Forwarded-For": fake, "CF-Connecting-IP": fake}).Code == 429 {
			limited = true
			break
		}
	}
	if !limited {
		t.Error("forged forwarding headers bypassed the limit")
	}
}

func TestLimiterMemoryIsBounded(t *testing.T) {
	l := newLimiter(1, 1)
	now := time.Unix(0, 0)
	for i := 0; i < maxBuckets*3; i++ {
		l.allow("k"+strings.Repeat("x", i%7)+string(rune(i)), now) // distinct keys, all draining
	}
	if len(l.m) > maxBuckets {
		t.Errorf("limiter grew to %d buckets", len(l.m))
	}
}

func TestEdgeKeysIPv6ByPrefix(t *testing.T) {
	e, h := newTestEdge(t)
	e.now = func() time.Time { return time.Unix(1_700_000_000, 0) }
	// Rotating addresses inside one /64 must not mint fresh budgets.
	limited := false
	for i := 0; i < 200; i++ {
		ip := "[2001:db8:1:2::" + strconv.Itoa(i+1) + "]"
		if do(h, "GET", "/v1/stats", ip, nil).Code == 429 {
			limited = true
			break
		}
	}
	if !limited {
		t.Error("rotating IPv6 addresses inside one /64 bypassed the limit")
	}
	if do(h, "GET", "/v1/stats", "[2001:db8:1:3::1]", nil).Code != 200 {
		t.Error("another /64 was limited")
	}
	if got := rateKey("203.0.113.9"); got != "203.0.113.9" {
		t.Errorf("IPv4 key = %q", got)
	}
}

func TestDemoBudgetPerVisitor(t *testing.T) {
	hits := 0
	h := demoBudget(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hits++ }), newLimiter(demoPerIPDay/86400.0, demoPerIPDay))
	for i := 0; i < demoPerIPDay+3; i++ {
		do(h, "POST", "/x402/demo", "7.7.7.7", nil)
	}
	if hits != demoPerIPDay {
		t.Errorf("visitor started %d purchases, want %d", hits, demoPerIPDay)
	}
	if w := do(h, "POST", "/x402/demo", "8.8.8.8", nil); w.Code != 200 {
		t.Errorf("another visitor refused: %d", w.Code)
	}
	if w := do(h, "GET", "/x402/demo", "7.7.7.7", nil); w.Code != 200 || hits != demoPerIPDay+2 {
		t.Errorf("status reads must not be charged")
	}
	if w := do(h, "POST", "/x402/demo", "7.7.7.7", nil); w.Code != 429 || !strings.Contains(w.Body.String(), `"fallback":true`) {
		t.Errorf("refusal shape: %d %s", w.Code, w.Body.String())
	}
}
