package main

import (
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/ethereum/go-ethereum/ethclient"
)

const (
	testChain  = int64(84532)
	testEscrow = "0xA089F3b41838cB88e9389e4A76Ff838d5E1138cF"
	buyerAddr  = "0x1090551dc7c65d06E2119d2d20993D2fd0934324"
	sellerB    = "0x1254205b25B8fa17546Ed70aDD7b7e1e9a7cd008"
	sellerA    = "0xd06d3C60fb0A60b9526F53409482d1fC9b53D5ba"
	// testVerifier judges tasks 1–3; task 4 names another verifier, as anyone may.
	testVerifier    = "0x984Cf504165c1BE7C734A4bec527736bf0102084"
	foreignVerifier = "0x00000000000000000000000000000000000A11CE"
)

// testSeed is a fixed signing seed for tests only (never deployed).
var testSeed = func() []byte {
	b, _ := hex.DecodeString(strings.Repeat("11", 32) + strings.Repeat("22", 32))
	return b
}()

// seededStore holds four tasks in every state, with attempts.
func seededStore(t testing.TB) *Store {
	t.Helper()
	s, err := OpenStore(filepath.Join(t.TempDir(), "i.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	rows := []struct {
		id                    int64
		seller, state         string
		terminal, payout, fee any
		refunded              any
		attempts              []bool
		verifier              string
	}{
		{1, sellerA, "Reclaimed", "0xt1", nil, nil, "100000", []bool{false}, testVerifier},
		{2, sellerB, "Captured", "0xt2", "99000", "1000", nil, []bool{false, true}, testVerifier},
		{3, sellerB, "Open", nil, nil, nil, nil, nil, testVerifier},
		{4, sellerA, "Voided", "0xt4", nil, nil, "100000", nil, foreignVerifier},
	}
	tx, _ := s.db.Begin()
	for _, r := range rows {
		if _, err := tx.Exec(`INSERT INTO tasks(chain_id, escrow, task_id, policy_hash, buyer, seller, verifier, target,
			invariant_id, max_amount, deadline, version, created_tx, created_block, state, terminal_tx, payout, fee, refunded)
			VALUES(?,?,?,'0xp',?,?,?,'0xt','0xi','100000',1800000000,1,'0xc',?,?,?,?,?,?)`,
			testChain, testEscrow, r.id, buyerAddr, r.seller, r.verifier, 100+r.id, r.state, r.terminal, r.payout, r.fee, r.refunded); err != nil {
			t.Fatal(err)
		}
		for i, passed := range r.attempts {
			p := 0
			if passed {
				p = 1
			}
			if _, err := tx.Exec(`INSERT INTO attempts(chain_id, tx_hash, log_index, escrow, task_id, attempt, evidence_hash, passed, block_number)
				VALUES(?,?,?,?,?,?,'0xe',?,?)`, testChain, "0xa"+string(rune('0'+r.id)), i, testEscrow, r.id, i+1, p, 200+r.id); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	return s
}

// testAPI is the full handler (edge included) over a seeded store, signing with testSeed.
func testAPI(t testing.TB, mut ...func(*APIServer)) (*APIServer, http.Handler) {
	t.Helper()
	sg, err := NewSigner(testSeed)
	if err != nil {
		t.Fatal(err)
	}
	a := &APIServer{Store: seededStore(t), Ingestor: &Ingestor{}, ChainID: testChain, EscrowHex: testEscrow,
		VerifierVersion: "vault-exploit-v1", VerifierHex: testVerifier, Explorer: "https://sepolia.basescan.org", Signer: sg}
	for _, m := range mut {
		m(a)
	}
	t.Cleanup(func() { answerSigner = nil })
	return a, a.Handler()
}

func getReq(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

// ---------------------------------------------------------------- fake JSON-RPC node

// fakeChain answers eth_call by 4-byte selector. A handler returns either a result or
// revert data (encoded as a JSON-RPC error with data, as nodes do).
type fakeChain struct {
	mu    sync.Mutex
	calls map[string]func(to string, data []byte) (out []byte, revert []byte)
	seen  int
	// rpc answers other methods: a result to marshal, or an error sent as a JSON-RPC error.
	rpc map[string]func(params []json.RawMessage) (any, error)
}

func newFakeChain() *fakeChain {
	return &fakeChain{calls: map[string]func(string, []byte) ([]byte, []byte){}, rpc: map[string]func([]json.RawMessage) (any, error){}}
}

func (f *fakeChain) on(sig string, fn func(to string, data []byte) ([]byte, []byte)) {
	m, err := method(sig)
	if err != nil {
		panic(err)
	}
	f.calls[hex.EncodeToString(m.ID)] = fn
}

func (f *fakeChain) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	var req struct {
		ID     json.RawMessage   `json:"id"`
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
	}
	_ = json.Unmarshal(body, &req)
	reply := func(v map[string]any) {
		v["jsonrpc"], v["id"] = "2.0", req.ID
		_ = json.NewEncoder(w).Encode(v)
	}
	f.mu.Lock()
	h := f.rpc[req.Method]
	f.mu.Unlock()
	if h != nil {
		res, err := h(req.Params)
		if err != nil {
			reply(map[string]any{"error": map[string]any{"code": -32000, "message": err.Error()}})
		} else {
			reply(map[string]any{"result": res})
		}
		return
	}
	switch req.Method {
	case "eth_chainId":
		reply(map[string]any{"result": "0x1"})
		return
	case "eth_call":
		var call struct {
			To    string `json:"to"`
			Data  string `json:"data"`
			Input string `json:"input"`
		}
		_ = json.Unmarshal(req.Params[0], &call)
		d := call.Input
		if d == "" {
			d = call.Data
		}
		data, _ := hex.DecodeString(strings.TrimPrefix(d, "0x"))
		f.mu.Lock()
		f.seen++
		fn := f.calls[hex.EncodeToString(data[:4])]
		f.mu.Unlock()
		if fn == nil {
			reply(map[string]any{"error": map[string]any{"code": 3, "message": "execution reverted"}})
			return
		}
		out, rev := fn(strings.ToLower(call.To), data)
		if rev != nil {
			reply(map[string]any{"error": map[string]any{"code": 3, "message": "execution reverted", "data": "0x" + hex.EncodeToString(rev)}})
			return
		}
		reply(map[string]any{"result": "0x" + hex.EncodeToString(out)})
		return
	}
	reply(map[string]any{"error": map[string]any{"code": -32601, "message": "method not found"}})
}

func (f *fakeChain) client(t *testing.T) *ethclient.Client {
	t.Helper()
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	c, err := ethclient.Dial(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// pack ABI-encodes values for a method's outputs.
func packOut(t *testing.T, sig string, vals ...any) []byte {
	t.Helper()
	m, err := method(sig)
	if err != nil {
		t.Fatal(err)
	}
	b, err := m.Outputs.Pack(vals...)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
