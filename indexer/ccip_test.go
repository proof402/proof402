package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
)

func TestNamehashAndEncodings(t *testing.T) {
	// EIP-137 vectors.
	if got := namehash("").Hex(); got != "0x0000000000000000000000000000000000000000000000000000000000000000" {
		t.Errorf("namehash('') = %s", got)
	}
	if got := namehash("eth").Hex(); got != "0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae" {
		t.Errorf("namehash(eth) = %s", got)
	}
	if got := namehash("foo.eth").Hex(); got != "0xde9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f" {
		t.Errorf("namehash(foo.eth) = %s", got)
	}
	if got := hex.EncodeToString(dnsEncode("b.pay402.base.eth")); got != "0162067061793430320462617365036574680"+"0" {
		t.Errorf("dnsEncode = %s", got)
	}
	// Same string the site computes (inspector/src/agents.ts erc7930).
	if got := erc7930(84532, common.HexToAddress("0x8063564c4d1d4a69a246db493e0f43473bb4a96a")); got != "0x0001000003014a34148063564c4d1d4a69a246db493e0f43473bb4a96a" {
		t.Errorf("erc7930 = %s", got)
	}
	for name, ok := range map[string]bool{"b.pay402.base.eth": true, "Vitalik.eth": false, "": false, "a..eth": false, ".eth": false, "ñ.eth": false, "x_y.eth": true} {
		if asciiName(name) != ok {
			t.Errorf("asciiName(%q) = %v", name, !ok)
		}
	}
}

func TestMethodSignatureParsing(t *testing.T) {
	for _, bad := range []string{"noparens", "f(uint256", "f(uint256)(", "f(notatype)()"} {
		if _, err := method(bad); err == nil {
			t.Errorf("%q parsed", bad)
		}
	}
	m, err := method("getAgentWallet(uint256)(address)")
	if err != nil || hex.EncodeToString(m.ID) != "00339509" {
		t.Errorf("selector %x %v", m.ID, err)
	}
}

// ensWorld fakes the Universal Resolver: resolveWithGateways answers with an
// OffchainLookup to a fake gateway, whose answer the callback turns into the record.
type ensWorld struct {
	chain     *fakeChain
	gateway   *httptest.Server
	addr      map[string]common.Address
	text      map[string]string // name|key → value
	lookups   atomic.Int32
	badSender bool
}

func newENSWorld(t *testing.T) *ensWorld {
	w := &ensWorld{chain: newFakeChain(), addr: map[string]common.Address{}, text: map[string]string{}}
	bytesTy, _ := abi.NewType("bytes", "", nil)
	w.gateway = httptest.NewTLSServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		var req struct{ Sender, Data string }
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &req)
		// The gateway's answer is just the original request echoed; the callback resolves it.
		_ = json.NewEncoder(rw).Encode(map[string]string{"data": req.Data})
	}))
	t.Cleanup(w.gateway.Close)
	ur := strings.ToLower(UniversalResolver.Hex())
	w.chain.on("resolveWithGateways(bytes,bytes,string[])(bytes,address)", func(to string, data []byte) ([]byte, []byte) {
		if to != ur {
			return nil, []byte{}
		}
		w.lookups.Add(1)
		sender := UniversalResolver
		if w.badSender {
			sender = common.HexToAddress("0xbad")
		}
		cb, _ := method("resolveCallback(bytes,bytes)(bytes,address)")
		rev, _ := offchainLookup.Pack(sender, []string{"x-batch-gateway:true", w.gateway.URL}, data[4:], [4]byte(cb.ID), []byte("extra"))
		return nil, append(append([]byte{}, offchainLookupID...), rev...)
	})
	w.chain.on("resolveCallback(bytes,bytes)(bytes,address)", func(to string, data []byte) ([]byte, []byte) {
		vals, err := abi.Arguments{{Type: bytesTy}, {Type: bytesTy}}.Unpack(data[4:])
		if err != nil || string(vals[1].([]byte)) != "extra" {
			return nil, []byte{}
		}
		m, _ := method("resolveWithGateways(bytes,bytes,string[])(bytes,address)")
		in, _ := m.Inputs.Unpack(vals[0].([]byte))
		name := decodeDNS(in[0].([]byte))
		rec := in[1].([]byte)
		var out []byte
		switch hex.EncodeToString(rec[:4]) {
		case "3b3b57de": // addr(bytes32)
			am, _ := method("addr(bytes32)(address)")
			out, _ = am.Outputs.Pack(w.addr[name])
		case "59d1d43c": // text(bytes32,string)
			tm, _ := method("text(bytes32,string)(string)")
			args, _ := tm.Inputs.Unpack(rec[4:])
			out, _ = tm.Outputs.Pack(w.text[name+"|"+args[1].(string)])
		}
		res, _ := m.Outputs.Pack(out, common.HexToAddress("0x5e"))
		return res, nil
	})
	return w
}

func (w *ensWorld) resolver(t *testing.T) *ENSResolver {
	r := NewENSResolver(w.chain.client(t))
	r.HTTP = w.gateway.Client()
	return r
}

func decodeDNS(b []byte) string {
	var labels []string
	for i := 0; i < len(b) && b[i] != 0; {
		n := int(b[i])
		labels = append(labels, string(b[i+1:i+1+n]))
		i += n + 1
	}
	return strings.Join(labels, ".")
}

func TestCCIPReadResolvesThroughGateway(t *testing.T) {
	w := newENSWorld(t)
	r := w.resolver(t)
	w.addr["b.pay402.base.eth"] = common.HexToAddress(sellerB)
	w.text["b.pay402.base.eth|k"] = "v"
	got, err := r.Addr(context.Background(), "b.pay402.base.eth")
	if err != nil || got != common.HexToAddress(sellerB) {
		t.Fatalf("addr: %s %v", got.Hex(), err)
	}
	if v, err := r.Text(context.Background(), "b.pay402.base.eth", "k"); err != nil || v != "v" {
		t.Fatalf("text: %q %v", v, err)
	}
	// A lookup whose sender is not the contract called is refused (EIP-3668).
	w.badSender = true
	if _, err := r.Addr(context.Background(), "b.pay402.base.eth"); err == nil || !strings.Contains(err.Error(), "sender") {
		t.Errorf("foreign sender accepted: %v", err)
	}
}

func TestCCIPGatewayFailures(t *testing.T) {
	w := newENSWorld(t)
	r := w.resolver(t)
	w.gateway.Close() // every gateway down: an error, not a hang or a wrong answer
	if _, err := r.Addr(context.Background(), "x.eth"); err == nil {
		t.Error("resolution succeeded with no gateway")
	}
}

// ---------------------------------------------------------------- agents

func registrationURI(file map[string]any) string {
	b, _ := json.Marshal(file)
	return "data:application/json;base64," + base64.StdEncoding.EncodeToString(b)
}

func agentsWorld(t *testing.T) (*Agents, *ensWorld) {
	w := newENSWorld(t)
	reg := common.HexToAddress("0x8063564c4d1d4a69a246db493e0f43473bb4a96a")
	wallets := map[int64]common.Address{1: common.HexToAddress(buyerAddr), 2: common.HexToAddress(sellerA), 3: common.HexToAddress(sellerB)}
	files := map[int64]string{
		1: registrationURI(map[string]any{"name": "buyer.pay402.base.eth", "services": []map[string]any{{"name": "ENS", "endpoint": "buyer.pay402.base.eth"}}}),
		2: registrationURI(map[string]any{"name": "a.pay402.base.eth", "services": []map[string]any{{"name": "ENS", "endpoint": "a.pay402.base.eth"}}}),
		3: registrationURI(map[string]any{"name": "b.pay402.base.eth", "x402Support": true, "services": []map[string]any{
			{"name": "ENS", "endpoint": "B.pay402.base.eth"},
			{"name": "x402", "endpoint": "https://proof402.isworking.dev/x402/audit", "capabilities": []string{"exploit-audit"}},
		}}),
	}
	w.chain.on("nextAgentId()(uint256)", func(string, []byte) ([]byte, []byte) { return packOut(t, "nextAgentId()(uint256)", big.NewInt(4)), nil })
	w.chain.on("getAgentWallet(uint256)(address)", func(_ string, d []byte) ([]byte, []byte) {
		return packOut(t, "getAgentWallet(uint256)(address)", wallets[new(big.Int).SetBytes(d[4:]).Int64()]), nil
	})
	w.chain.on("tokenURI(uint256)(string)", func(_ string, d []byte) ([]byte, []byte) {
		return packOut(t, "tokenURI(uint256)(string)", files[new(big.Int).SetBytes(d[4:]).Int64()]), nil
	})
	c := w.chain.client(t)
	ens := NewENSResolver(c)
	ens.HTTP = w.gateway.Client()
	g := &Agents{Registry: reg, ChainID: 84532, Chain: c, ENS: map[int64]*ENSResolver{1: ens}, HTTP: http.DefaultClient}
	key := func(id int64) string { return g.ensip25Key(id) }
	// buyer: both directions hold. a: resolves elsewhere. b: right wallet, no ENSIP-25 record.
	w.addr["buyer.pay402.base.eth"], w.text["buyer.pay402.base.eth|"+key(1)] = common.HexToAddress(buyerAddr), "1"
	w.addr["a.pay402.base.eth"], w.text["a.pay402.base.eth|"+key(2)] = common.HexToAddress(sellerB), "1"
	w.addr["b.pay402.base.eth"] = common.HexToAddress(sellerB)
	return g, w
}

func TestAgentsTwoWayNameRule(t *testing.T) {
	g, w := agentsWorld(t)
	list, err := g.List(context.Background())
	if err != nil || len(list) != 3 {
		t.Fatalf("list: %v %v", list, err)
	}
	if a := list[0]; !a.NameCheck.Verified || a.Display != "buyer.pay402.base.eth" {
		t.Errorf("buyer should be verified: %+v %+v", a, a.NameCheck)
	}
	if a := list[1]; a.NameCheck.Verified || a.Display != a.Wallet || !a.NameCheck.ENSIP25 {
		t.Errorf("a resolves to another wallet, must show the address: %+v", a.NameCheck)
	}
	if a := list[2]; a.NameCheck.Verified || a.NameCheck.ENSIP25 || a.Name != "b.pay402.base.eth" {
		t.Errorf("b lacks the ENSIP-25 record, must not be verified: %+v", a.NameCheck)
	}
	if !hasCapability(list[2], "EXPLOIT-AUDIT") || hasCapability(list[0], "exploit-audit") {
		t.Error("capability match")
	}
	// Cached: a second call within a minute reads nothing from the chain.
	before := w.chain.seen
	if _, err := g.List(context.Background()); err != nil || w.chain.seen != before {
		t.Errorf("second List hit the chain (%d → %d calls)", before, w.chain.seen)
	}
}

func TestAgentsHTTP(t *testing.T) {
	g, _ := agentsWorld(t)
	_, h := testAPI(t, func(a *APIServer) { a.Agents = g })
	var all struct {
		Count  int         `json:"count"`
		Agents []AgentInfo `json:"agents"`
	}
	_ = json.Unmarshal(getReq(t, h, "/v1/agents?capability=exploit-audit").Body.Bytes(), &all)
	if all.Count != 1 || all.Agents[0].AgentID != 3 {
		t.Errorf("capability filter: %+v", all)
	}
	if rec := getReq(t, h, "/v1/agents/1"); rec.Code != 200 || !bytes.Contains(rec.Body.Bytes(), []byte(`"verified":true`)) {
		t.Errorf("one agent: %d %s", rec.Code, rec.Body)
	}
	for p, code := range map[string]int{"/v1/agents/9": 404, "/v1/agents/x": 400} {
		if rec := getReq(t, h, p); rec.Code != code {
			t.Errorf("%s: %d, want %d", p, rec.Code, code)
		}
	}
	r := mcpCall(t, h, "list_agents", `{"capability":"exploit-audit"}`)
	if text := r["content"].([]any)[0].(map[string]any)["text"]; text != getReq(t, h, "/v1/agents?capability=exploit-audit").Body.String() {
		t.Errorf("list_agents differs from the API: %v", text)
	}
	if r := mcpCall(t, h, "get_agent", `{"agent_id":3}`); r["isError"] != false {
		t.Errorf("get_agent: %v", r)
	}
	_ = fmt.Sprint
}

func TestRegistrationSources(t *testing.T) {
	g := &Agents{HTTP: http.DefaultClient, Files: precompressed{"/agents/b.json": &staticFile{raw: []byte(`{"name":"b","x402Support":true}`)}}}
	ctx := context.Background()
	if f, err := g.registration(ctx, "https://proof402.isworking.dev/agents/b.json"); err != nil || f.Name != "b" {
		t.Errorf("site file: %+v %v", f, err)
	}
	if f, err := g.registration(ctx, "data:application/json,%7B%22name%22%3A%22x%22%7D"); err != nil || f.Name != "x" {
		t.Errorf("plain data URI: %+v %v", f, err)
	}
	for _, bad := range []string{"ipfs://x", "http://plain.example/x.json", "data:application/json;base64,!!"} {
		if _, err := g.registration(ctx, bad); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
	big := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"name":"` + strings.Repeat("x", 70<<10) + `"}`))
	}))
	defer big.Close()
	g.HTTP = big.Client()
	if _, err := g.registration(ctx, big.URL+"/f.json"); err == nil {
		t.Error("a registration file over 64 KiB was accepted")
	}
}
