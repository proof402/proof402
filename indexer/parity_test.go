package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func mcpCall(t *testing.T, h http.Handler, tool string, args string) map[string]any {
	t.Helper()
	_, out := mcpPost(t, h, fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":%q,"arguments":%s}}`, tool, args))
	r, ok := out["result"].(map[string]any)
	if !ok {
		t.Fatalf("%s: no result: %v", tool, out)
	}
	return r
}

// Parity by construction: each read tool returns the API's exact bytes for its route,
// with the same signature, verified against the published keys.
func TestMCPMatchesAPIByteForByte(t *testing.T) {
	a, h := testAPI(t)
	cases := []struct{ tool, args, path string }{
		{"get_status", `{}`, "/health"},
		{"get_stats", `{}`, "/v1/stats"},
		{"list_tasks", `{"state":"Captured"}`, "/v1/tasks?limit=20&state=Captured"},
		{"list_tasks", `{"address":"` + sellerA + `","limit":5}`, "/v1/tasks?address=" + sellerA + "&limit=5"},
		{"get_task", `{"task_id":2}`, "/v1/tasks/84532/2"},
		{"get_receipt", `{"task_id":2}`, "/v1/tasks/84532/2/receipt"},
		{"get_signing_keys", `{}`, "/.well-known/proof402-keys.json"},
	}
	for _, c := range cases {
		api := getReq(t, h, c.path)
		r := mcpCall(t, h, c.tool, c.args)
		if r["isError"] != false {
			t.Fatalf("%s: %v", c.tool, r)
		}
		text := r["content"].([]any)[0].(map[string]any)["text"].(string)
		if text != api.Body.String() {
			t.Errorf("%s: MCP text differs from GET %s\nmcp: %s\napi: %s", c.tool, c.path, text, api.Body)
		}
		meta, _ := r["_meta"].(map[string]any)
		sigs, _ := meta["proof402/signatures"].([]any)
		if len(sigs) == 0 {
			t.Fatalf("%s: no signature in _meta", c.tool)
		}
		s0 := sigs[0].(map[string]any)
		if err := VerifyAnswer(a.Signer.Address, a.Signer.MLPub, s0["signature"].(string), s0["uri"].(string), []byte(text)); err != nil {
			t.Errorf("%s: signature: %v", c.tool, err)
		}
	}
	// get_task joins the attempts as a second, separately signed item.
	r := mcpCall(t, h, "get_task", `{"task_id":2}`)
	content := r["content"].([]any)
	if len(content) != 2 || content[1].(map[string]any)["text"] != getReq(t, h, "/v1/tasks/84532/2/attempts").Body.String() {
		t.Errorf("get_task attempts item: %v", content)
	}
	if sc := r["structuredContent"].(map[string]any); sc["task"] == nil || sc["attempts"] == nil {
		t.Errorf("get_task structured content: %v", sc)
	}
}

// Errors come back as tool errors with the API's message, never as protocol errors.
func TestMCPErrorsMirrorAPI(t *testing.T) {
	_, h := testAPI(t)
	for tool, args := range map[string]string{
		"get_task":           `{"task_id":999}`,
		"get_task ":          `{}`,
		"list_tasks":         `{"state":"Paid"}`,
		"get_payment_offer":  `{"endpoint":"https://evil.example/x402/audit"}`,
		"get_agent":          `{"agent_id":1}`,
		"get_payment_offer ": `{"endpoint":"https://proof402.isworking.dev/x402/audit"}`, // no seller configured
	} {
		r := mcpCall(t, h, strings.TrimSpace(tool), args)
		if r["isError"] != true {
			t.Errorf("%s %s: want a tool error, got %v", tool, args, r)
		}
	}
	if r := getReq(t, h, "/v1/tasks?state=Paid"); r.Code != 400 {
		t.Errorf("API bad state: %d", r.Code)
	}
	// Without a seller, /x402 is a JSON 404, not the site's HTML.
	if r := getReq(t, h, "/x402/audit"); r.Code != 404 || !strings.HasPrefix(r.Header().Get("Content-Type"), "application/json") {
		t.Errorf("/x402/audit without a seller: %d %s", r.Code, r.Header().Get("Content-Type"))
	}
}

// The tool list is the capability list: every tool names its API route, and the
// acting tools are marked as such.
func TestMCPToolCatalogue(t *testing.T) {
	_, h := testAPI(t, func(a *APIServer) {})
	_, out := mcpPost(t, h, `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`)
	acting := map[string]bool{"attempt_heist": true, "run_x402_demo": true}
	var names []string
	for _, tl := range out["result"].(map[string]any)["tools"].([]any) {
		m := tl.(map[string]any)
		name := m["name"].(string)
		names = append(names, name)
		desc := m["description"].(string)
		if !strings.HasPrefix(desc, "GET ") && !strings.HasPrefix(desc, "POST ") {
			t.Errorf("%s: description does not name its route: %q", name, desc[:30])
		}
		ro := m["annotations"].(map[string]any)["readOnlyHint"].(bool)
		if ro == acting[name] {
			t.Errorf("%s: readOnlyHint %v", name, ro)
		}
	}
	want := "get_status,list_tasks,get_task,get_receipt,check_task_onchain,get_stats,list_agents,get_agent,get_payment_offer,get_heist_status,attempt_heist,run_x402_demo,get_simulation,get_signing_keys"
	if got := strings.Join(names, ","); got != want {
		t.Errorf("tools:\n got %s\nwant %s", got, want)
	}
}

// The heist tool goes through the same guard as the web button, as the caller's IP.
func TestMCPHeistUsesTheGuard(t *testing.T) {
	_, h := testAPI(t, func(a *APIServer) {
		a.Heist = &HeistServer{}
		a.Guard = NewHeistGuard(0, 1, 0, nil)
		a.Guard.admit("192.0.2.1", time.Now()) // this caller's one attempt this hour is used
	})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"attempt_heist","arguments":{"task_id":3}}}`))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	r := out["result"].(map[string]any)
	text := r["content"].([]any)[0].(map[string]any)["text"].(string)
	if r["isError"] != false || !strings.Contains(text, `"fallback":true`) || !strings.Contains(text, "rate_limited") {
		t.Errorf("heist through MCP should hit the caller's rate limit: %v", r)
	}
}

func TestTaskFilters(t *testing.T) {
	a, h := testAPI(t)
	type res struct {
		Tasks    []map[string]any `json:"tasks"`
		Matching int              `json:"matching"`
	}
	q := func(p string) res {
		rec := getReq(t, h, p)
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", p, rec.Code, rec.Body)
		}
		var r res
		_ = json.Unmarshal(rec.Body.Bytes(), &r)
		return r
	}
	if r := q("/v1/tasks?state=Open"); r.Matching != 1 || r.Tasks[0]["task_id"] != float64(3) {
		t.Errorf("state=Open: %+v", r)
	}
	if r := q("/v1/tasks?address=" + strings.ToLower(sellerA)); r.Matching != 2 || r.Tasks[0]["task_id"] != float64(4) {
		t.Errorf("address (lower case) newest first: %+v", r)
	}
	if r := q("/v1/tasks?address=" + buyerAddr + "&limit=1"); r.Matching != 4 || len(r.Tasks) != 1 {
		t.Errorf("limit: %+v", r)
	}
	if r := q("/v1/tasks?limit=1000"); len(r.Tasks) != 4 {
		t.Errorf("limit above 100 is capped, not refused: %+v", r)
	}
	for _, bad := range []string{"?limit=0", "?limit=x", "?address=0x12", "?state=open"} {
		if rec := getReq(t, h, "/v1/tasks"+bad); rec.Code != 400 {
			t.Errorf("%s: %d, want 400", bad, rec.Code)
		}
	}
	// The unfiltered listing keeps its original shape (the site depends on it).
	var all struct {
		Tasks []Task `json:"tasks"`
		Count int    `json:"count"`
	}
	_ = json.Unmarshal(getReq(t, h, "/v1/tasks").Body.Bytes(), &all)
	if all.Count != 4 || all.Tasks[0].TaskID != 1 {
		t.Errorf("unfiltered listing changed shape: %+v", all)
	}
	_ = a
	_ = base64.StdEncoding
}

// read_doc on a server that has some docs but not the skill: a tool error, never a nil read.
func TestReadDocMissingFile(t *testing.T) {
	a, _ := testAPI(t)
	m := &MCPServer{api: a, files: precompressed{"/docs/api.md": &staticFile{raw: []byte("# API\n")}}}
	for name, wantErr := range map[string]bool{"api": false, "skill": true, "llms": true, "../x": true} {
		_, out := mcpPost(t, m, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read_doc","arguments":{"name":"`+name+`"}}}`)
		r, ok := out["result"].(map[string]any)
		if !ok || r["isError"] != wantErr {
			t.Errorf("read_doc %q: %v", name, out)
		}
	}
}

// A batch of tool calls is charged per call against the caller's own API budget:
// one POST cannot buy 16 in-process API calls for one token.
func TestMCPBatchSpendsCallerBudget(t *testing.T) {
	_, h := testAPI(t)
	call := `{"jsonrpc":"2.0","id":%d,"method":"tools/call","params":{"name":"get_stats","arguments":{}}}`
	batch := make([]string, 16)
	for i := range batch {
		batch[i] = fmt.Sprintf(call, i+1)
	}
	body := "[" + strings.Join(batch, ",") + "]"
	limited := false
	for round := 0; round < 4 && !limited; round++ { // burst 60: the fourth batch cannot fit
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(body))
		req.RemoteAddr = "198.51.100.7:4444"
		h.ServeHTTP(rec, req)
		if rec.Code == http.StatusTooManyRequests || strings.Contains(rec.Body.String(), "rate limited") {
			limited = true
		}
	}
	if !limited {
		t.Error("64 tool calls in four batches were not limited (burst is 60)")
	}
}
