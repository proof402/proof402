package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func mcpPost(t *testing.T, h http.Handler, body string) (int, map[string]any) {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestMCPProtocol(t *testing.T) {
	files := precompressed{"/SKILL.md": &staticFile{raw: []byte("# skill")}, "/docs/api.md": &staticFile{raw: []byte("# API")}}
	h := &MCPServer{api: &APIServer{ChainID: 84532}, files: files}

	code, out := mcpPost(t, h, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}`)
	res, _ := out["result"].(map[string]any)
	if code != 200 || res["protocolVersion"] != "2025-03-26" {
		t.Fatalf("initialize: %d %v", code, out)
	}
	if _, out = mcpPost(t, h, `{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"1999-01-01"}}`); out["result"].(map[string]any)["protocolVersion"] != mcpLatest {
		t.Errorf("unknown version should get %s: %v", mcpLatest, out)
	}
	if code, _ := mcpPost(t, h, `{"jsonrpc":"2.0","method":"notifications/initialized"}`); code != http.StatusAccepted {
		t.Errorf("notification: got %d, want 202", code)
	}

	_, out = mcpPost(t, h, `{"jsonrpc":"2.0","id":3,"method":"tools/list"}`)
	var names []string
	for _, tool := range out["result"].(map[string]any)["tools"].([]any) {
		tm := tool.(map[string]any)
		names = append(names, tm["name"].(string))
		if ann, _ := tm["annotations"].(map[string]any); ann["readOnlyHint"] != true {
			t.Errorf("%s is not marked read-only", tm["name"])
		}
	}
	if got := strings.Join(names, ","); got != "get_status,list_tasks,get_task,get_receipt,get_stats,check_task_onchain,read_doc" {
		t.Errorf("tools: %s", got)
	}

	_, out = mcpPost(t, h, `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"read_doc","arguments":{"name":"skill"}}}`)
	if r := out["result"].(map[string]any); r["isError"] != false || !strings.Contains(r["content"].([]any)[0].(map[string]any)["text"].(string), "# skill") {
		t.Errorf("read_doc: %v", out)
	}
	_, out = mcpPost(t, h, `{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"read_doc","arguments":{"name":"../etc"}}}`)
	if out["result"].(map[string]any)["isError"] != true {
		t.Errorf("read_doc outside the docs should fail: %v", out)
	}
	if _, out = mcpPost(t, h, `{"jsonrpc":"2.0","id":6,"method":"nope"}`); out["error"].(map[string]any)["code"].(float64) != -32601 {
		t.Errorf("unknown method: %v", out)
	}
	if _, out = mcpPost(t, h, `not json`); out["error"].(map[string]any)["code"].(float64) != -32700 {
		t.Errorf("parse error: %v", out)
	}

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/mcp", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET: %d, want 405", rec.Code)
	}
}

func TestUSDC(t *testing.T) {
	for in, want := range map[string]string{"99000": "0.099", "100000": "0.10", "1000000": "1.00", "4950000": "4.95", "1": "0.000001", "0": "0.00"} {
		if got := usdc(in); got != want {
			t.Errorf("usdc(%s) = %s, want %s", in, got, want)
		}
	}
}
