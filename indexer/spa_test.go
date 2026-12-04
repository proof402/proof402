package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSPARouting(t *testing.T) {
	dir := t.TempDir()
	put := func(rel, body string) {
		p := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	put("index.html", "console")
	put("docs/index.html", "docs index")
	put("docs/api/index.html", "docs api")
	put("docs/api.md", "# API")
	put("docs/404.html", "docs missing")
	put("assets/app-abc.js", "js")
	files := precompressed{}
	precompress(files, dir, "/")
	h := spa(files)

	cases := []struct {
		path, body string
		status     int
	}{
		{"/", "console", 200},
		{"/tasks/76", "console", 200},  // the console routes its own pages
		{"/pay", "console", 200},
		{"/docs", "docs index", 200},
		{"/docs/", "docs index", 200},
		{"/docs/api", "docs api", 200}, // a static page, not the console
		{"/docs/api/", "docs api", 200},
		{"/docs/api.md", "# API", 200},
		{"/docs/nope", "docs missing", 404},
		{"/assets/app-old.js", "", 404}, // a stale hashed chunk is never index.html
	}
	for _, c := range cases {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, c.path, nil))
		if rec.Code != c.status || (c.body != "" && strings.TrimSpace(rec.Body.String()) != c.body) {
			t.Errorf("%s: got %d %q, want %d %q", c.path, rec.Code, rec.Body.String(), c.status, c.body)
		}
	}
}
