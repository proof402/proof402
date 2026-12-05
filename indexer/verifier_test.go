package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
)

func getJSON(t *testing.T, h http.Handler, path string, v any) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	if rec.Code != 200 {
		t.Fatalf("GET %s: %d %s", path, rec.Code, rec.Body)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatal(err)
	}
}

// A receipt names this deployment's verifier version only for a task that names this
// deployment's verifier: the escrow accepts any verifier, including one that passes all.
func TestReceiptVouchesOnlyForThisVerifier(t *testing.T) {
	_, h := testAPI(t)
	var own, foreign ReceiptV1
	getJSON(t, h, "/v1/tasks/84532/2/receipt", &own)
	getJSON(t, h, "/v1/tasks/84532/4/receipt", &foreign)
	if own.Evidence.VerifierVersion != "vault-exploit-v1" {
		t.Errorf("own verifier: version %q", own.Evidence.VerifierVersion)
	}
	if foreign.Evidence.VerifierVersion != unrecognizedVerifier {
		t.Errorf("foreign verifier vouched for: version %q", foreign.Evidence.VerifierVersion)
	}
	if !strings.EqualFold(foreign.Commitment.Terms.Verifier, foreignVerifier) {
		t.Errorf("terms should keep the task's own verifier, got %s", foreign.Commitment.Terms.Verifier)
	}
}

// The site and agents learn which verifier is this deployment's from /health, and each
// task summary names its own.
func TestHealthAndSummariesNameTheVerifier(t *testing.T) {
	_, h := testAPI(t)
	var health map[string]any
	getJSON(t, h, "/health", &health)
	if health["verifier"] != testVerifier {
		t.Errorf("health verifier %v", health["verifier"])
	}
	var list struct{ Tasks []map[string]any }
	getJSON(t, h, "/v1/tasks?limit=10", &list)
	seen := map[string]bool{}
	for _, s := range list.Tasks {
		v, _ := s["verifier"].(string)
		seen[v] = true
	}
	if !seen[testVerifier] || !seen[foreignVerifier] {
		t.Errorf("summaries should carry each task's verifier, saw %v", seen)
	}
}

func TestHeistAttacksOnlyOpenTasksOfThisVerifier(t *testing.T) {
	own, other := common.HexToAddress(testVerifier), common.HexToAddress(foreignVerifier)
	cases := []struct {
		name     string
		state    uint8
		verifier common.Address
		now      uint64
		want     string // substring of the refusal; "" = allowed
	}{
		{"open, own verifier", 1, own, 100, ""},
		{"no such task", 0, common.Address{}, 100, "does not exist"},
		{"settled", 2, own, 100, "already settled (Captured)"},
		{"foreign verifier", 1, other, 100, "not this deployment's verifier"},
		{"past deadline", 1, own, 201, "past its deadline"},
	}
	for _, c := range cases {
		got := heistTargetProblem(7, c.state, c.verifier, own, 200, c.now)
		if (c.want == "") != (got == "") || !strings.Contains(got, c.want) {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}
