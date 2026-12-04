package main

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"flag"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
)

var updateFixtures = flag.Bool("update", false, "rewrite testdata fixtures")

func TestSignVerifyRoundTrip(t *testing.T) {
	s, err := NewSigner(testSeed)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"task_id":2,"state":"Captured"}` + "\n")
	h, err := s.Sign("/v1/tasks/84532/2", body)
	if err != nil {
		t.Fatal(err)
	}
	if err := VerifyAnswer(s.Address, s.MLPub, h, "/v1/tasks/84532/2", body); err != nil {
		t.Fatalf("valid answer rejected: %v", err)
	}
	// Any change to the body, the question or the signer must fail.
	for name, f := range map[string]func() error{
		"body": func() error {
			return VerifyAnswer(s.Address, s.MLPub, h, "/v1/tasks/84532/2", []byte(`{"task_id":2,"state":"Reclaimed"}`+"\n"))
		},
		"uri":    func() error { return VerifyAnswer(s.Address, s.MLPub, h, "/v1/tasks/84532/3", body) },
		"signer": func() error { return VerifyAnswer(common.HexToAddress("0x1"), s.MLPub, h, "/v1/tasks/84532/2", body) },
		"ml key": func() error {
			other, _ := NewSigner(append(append([]byte{}, testSeed[:32]...), make([]byte, 32)...))
			return VerifyAnswer(s.Address, other.MLPub, h, "/v1/tasks/84532/2", body)
		},
		"ecdsa sig flipped": func() error {
			i := strings.Index(h, "secp256k1=0x") + len("secp256k1=0x") + 10
			b := []byte(h)
			if b[i] == '0' {
				b[i] = '1'
			} else {
				b[i] = '0'
			}
			return VerifyAnswer(s.Address, s.MLPub, string(b), "/v1/tasks/84532/2", body)
		},
		"garbage": func() error { return VerifyAnswer(s.Address, s.MLPub, "keyid=x", "/", body) },
	} {
		if f() == nil {
			t.Errorf("%s: tampered answer accepted", name)
		}
	}
	// The same answer is signed once (cached).
	h2, _ := s.Sign("/v1/tasks/84532/2", body)
	if h2 != h {
		t.Error("identical answer signed twice")
	}
}

func TestSignerSeedRules(t *testing.T) {
	if _, err := NewSigner(make([]byte, 63)); err == nil {
		t.Error("short seed accepted")
	}
	if _, err := NewSigner(make([]byte, 64)); err == nil {
		t.Error("zero secp256k1 key accepted")
	}
	if _, err := ParseSeed("0xzz"); err == nil {
		t.Error("non-hex seed accepted")
	}
	a, _ := NewSigner(testSeed)
	b, _ := NewSigner(testSeed)
	if a.KeyID != b.KeyID || a.Address != b.Address {
		t.Error("the same seed gave different keys")
	}
}

func TestSignCacheIsBounded(t *testing.T) {
	s, _ := NewSigner(testSeed)
	for i := 0; i < signCacheSize+50; i++ {
		if _, err := s.Sign("/x", []byte{byte(i), byte(i >> 8)}); err != nil {
			t.Fatal(err)
		}
	}
	if len(s.cache) != signCacheSize || len(s.order) != signCacheSize {
		t.Errorf("cache %d / %d entries, want %d", len(s.cache), len(s.order), signCacheSize)
	}
}

// Every JSON answer is signed, the keys document is published, and a 304 carries no body.
func TestAPIAnswersAreSigned(t *testing.T) {
	a, h := testAPI(t)
	keys := getReq(t, h, "/.well-known/proof402-keys.json")
	var doc struct {
		Keys []struct{ Keyid, Secp256k1, Mldsa65 string } `json:"keys"`
	}
	if err := json.Unmarshal(keys.Body.Bytes(), &doc); err != nil || len(doc.Keys) != 1 {
		t.Fatalf("keys document: %v %s", err, keys.Body)
	}
	if doc.Keys[0].Secp256k1 != a.Signer.Address.Hex() || doc.Keys[0].Keyid != a.Signer.KeyID {
		t.Fatalf("keys document does not match the signer: %+v", doc.Keys[0])
	}
	ml, _ := base64.StdEncoding.DecodeString(doc.Keys[0].Mldsa65)
	for _, p := range []string{"/health", "/v1/tasks", "/v1/tasks?state=Captured", "/v1/tasks/84532/2", "/v1/tasks/84532/2/attempts", "/v1/tasks/84532/2/receipt", "/v1/stats"} {
		rec := getReq(t, h, p)
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", p, rec.Code, rec.Body)
		}
		sig := rec.Header().Get(signHeader)
		if sig == "" {
			t.Fatalf("%s: unsigned", p)
		}
		if err := VerifyAnswer(common.HexToAddress(doc.Keys[0].Secp256k1), ml, sig, p, rec.Body.Bytes()); err != nil {
			t.Errorf("%s: %v", p, err)
		}
	}
	// A page on another origin must be able to read both the header and the keys.
	if exp := getReq(t, h, "/v1/stats").Header().Get("Access-Control-Expose-Headers"); !strings.Contains(exp, signHeader) {
		t.Errorf("CORS does not expose %s: %q", signHeader, exp)
	}
	if k := getReq(t, h, "/.well-known/proof402-keys.json").Header(); k.Get("Access-Control-Allow-Origin") != "*" || k.Get("Cross-Origin-Resource-Policy") != "cross-origin" {
		t.Errorf("keys document is not readable cross-origin: %v", k)
	}
}

// testdata/signed-answer.json lets the browser's verifier (inspector, bun test) check a
// signature made by this code: the two implementations must agree byte for byte.
func TestSignedAnswerFixture(t *testing.T) {
	path := "testdata/signed-answer.json"
	if *updateFixtures {
		s, _ := NewSigner(testSeed)
		body := `{"task_id":76,"state":"Captured","payout":"99000"}` + "\n"
		h, _ := s.Sign("/v1/tasks/84532/76", []byte(body))
		doc := map[string]any{"uri": "/v1/tasks/84532/76", "body": body, "header": h, "keys": s.KeysDocument()}
		b, _ := json.MarshalIndent(doc, "", "  ")
		_ = os.MkdirAll("testdata", 0o755)
		if err := os.WriteFile(path, append(b, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v (run go test -run TestSignedAnswerFixture -update)", err)
	}
	var fx struct {
		URI, Body, Header string
		Keys              struct {
			Keys []struct{ Secp256k1, Mldsa65 string } `json:"keys"`
		}
	}
	if err := json.Unmarshal(raw, &fx); err != nil {
		t.Fatal(err)
	}
	ml, _ := base64.StdEncoding.DecodeString(fx.Keys.Keys[0].Mldsa65)
	if err := VerifyAnswer(common.HexToAddress(fx.Keys.Keys[0].Secp256k1), ml, fx.Header, fx.URI, []byte(fx.Body)); err != nil {
		t.Fatal(err)
	}
}

// Compressed answers come from pooled writers: every one must decompress to exactly the
// bytes that were signed, however the pool is reused.
func TestGzipAnswersDecompressToSignedBytes(t *testing.T) {
	a, h := testAPI(t)
	for i := 0; i < 5; i++ {
		for _, p := range []string{"/v1/tasks", "/v1/tasks/84532/2/receipt", "/v1/tasks?limit=4"} {
			plain := getReq(t, h, p).Body.Bytes()
			req := httptest.NewRequest(http.MethodGet, p, nil)
			req.Header.Set("Accept-Encoding", "gzip")
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Header().Get("Content-Encoding") != "gzip" {
				t.Fatalf("%s: not compressed", p)
			}
			zr, err := gzip.NewReader(rec.Body)
			if err != nil {
				t.Fatal(err)
			}
			body, err := io.ReadAll(zr)
			if err != nil || !bytes.Equal(body, plain) {
				t.Fatalf("%s (round %d): decompressed body differs (%v)", p, i, err)
			}
			if err := VerifyAnswer(a.Signer.Address, a.Signer.MLPub, rec.Header().Get(signHeader), p, body); err != nil {
				t.Fatalf("%s: %v", p, err)
			}
		}
	}
}
