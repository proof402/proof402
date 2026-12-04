package main

// Agents: the ERC-8004 registry on the indexed chain, each agent's registration file,
// and its ENS name checked both ways — the same rule the site's Agents page applies in
// the browser. A name is shown only when the name resolves to the agent's wallet AND
// carries the ENSIP-25 record agent-registration[<registry>][<agentId>] = "1".
//
//	GET /v1/agents              every agent (cached for a minute)
//	GET /v1/agents/{agentId}    one agent
//
// Optional query: ?capability=<x402 capability> keeps agents that sell it.

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum/common"
)

const siteHost = "proof402.isworking.dev"

type AgentService struct {
	Name         string   `json:"name"`
	Endpoint     string   `json:"endpoint"`
	Version      string   `json:"version,omitempty"`
	ChainID      int64    `json:"chainId,omitempty"`
	Capabilities []string `json:"capabilities,omitempty"`
}

type NameCheck struct {
	Network  string `json:"network"`
	Resolved string `json:"resolved_address,omitempty"`
	ENSIP25  bool   `json:"ensip25_record"`
	Verified bool   `json:"verified"`
	Error    string `json:"error,omitempty"`
}

type AgentInfo struct {
	AgentID      int64          `json:"agent_id"`
	Wallet       string         `json:"wallet"`
	Account      string         `json:"account"`
	Display      string         `json:"display"`
	Name         string         `json:"claimed_name,omitempty"`
	NameCheck    *NameCheck     `json:"name_check,omitempty"`
	Description  string         `json:"description,omitempty"`
	Services     []AgentService `json:"services"`
	X402         bool           `json:"x402_support"`
	Active       bool           `json:"active"`
	Registration string         `json:"registration_uri"`
	Error        string         `json:"error,omitempty"`
}

// Agents discovers and caches the registry's agents.
type Agents struct {
	Registry common.Address
	ChainID  int64
	Chain    Caller                 // the registry's chain
	ENS      map[int64]*ENSResolver // name networks: 1 = Ethereum, 11155111 = Sepolia
	Files    precompressed          // the site's own registration files, read without a request
	HTTP     *http.Client

	mu      sync.Mutex
	at      time.Time
	list    []AgentInfo
	listErr error
}

const (
	maxAgents    = 256
	agentWorkers = 8
)

var ensNetworkLabel = map[int64]string{1: "Ethereum", 11155111: "Sepolia"}

func (g *Agents) ensip25Key(agentID int64) string {
	return fmt.Sprintf("agent-registration[%s][%d]", erc7930(g.ChainID, g.Registry), agentID)
}

// List returns every agent, refreshed at most once a minute.
func (g *Agents) List(ctx context.Context) ([]AgentInfo, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.at.IsZero() && time.Since(g.at) < time.Minute {
		return g.list, g.listErr
	}
	ctx, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	g.list, g.listErr = g.discover(ctx)
	g.at = time.Now()
	return g.list, g.listErr
}

func (g *Agents) discover(ctx context.Context) ([]AgentInfo, error) {
	v, err := callView(ctx, g.Chain, g.Registry, "nextAgentId()(uint256)")
	if err != nil {
		return nil, fmt.Errorf("agent registry %s: %v", g.Registry.Hex(), err)
	}
	// Registering is permissionless, so the work per refresh is bounded: the first
	// maxAgents entries, at most agentWorkers read at a time.
	next := min(v[0].(*big.Int).Int64(), maxAgents+1)
	out := make([]AgentInfo, 0, max(0, next-1))
	var wg sync.WaitGroup
	results := make([]AgentInfo, max(0, next-1))
	sem := make(chan struct{}, agentWorkers)
	for id := int64(1); id < next; id++ {
		wg.Add(1)
		go func(id int64) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			results[id-1] = g.one(ctx, id)
		}(id)
	}
	wg.Wait()
	out = append(out, results...)
	return out, nil
}

func (g *Agents) one(ctx context.Context, id int64) AgentInfo {
	a := AgentInfo{AgentID: id, Services: []AgentService{}}
	w, err := callView(ctx, g.Chain, g.Registry, "getAgentWallet(uint256)(address)", big.NewInt(id))
	if err != nil {
		a.Error = err.Error()
		return a
	}
	wallet := w[0].(common.Address)
	a.Wallet = wallet.Hex()
	a.Account = fmt.Sprintf("eip155:%d:%s", g.ChainID, wallet.Hex())
	a.Display = wallet.Hex()
	u, err := callView(ctx, g.Chain, g.Registry, "tokenURI(uint256)(string)", big.NewInt(id))
	if err != nil {
		a.Error = err.Error()
		return a
	}
	a.Registration = u[0].(string)
	file, err := g.registration(ctx, a.Registration)
	if err != nil {
		a.Error = "registration file: " + err.Error()
		return a
	}
	a.Description, a.X402, a.Active = file.Description, file.X402Support, file.Active
	if file.Services != nil {
		a.Services = file.Services
	}
	if len(a.Registration) > 200 { // data: URIs are long; the parsed fields carry the content
		a.Registration = a.Registration[:200] + "…"
	}
	for _, s := range file.Services {
		if s.Name != "ENS" || s.Endpoint == "" {
			continue
		}
		a.Name = strings.ToLower(s.Endpoint)
		net := s.ChainID
		if net == 0 {
			net = 1
		}
		a.NameCheck = g.checkName(ctx, a.Name, net, wallet, id)
		if a.NameCheck.Verified {
			a.Display = a.Name
		}
		break
	}
	return a
}

type registrationFile struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Services    []AgentService `json:"services"`
	X402Support bool           `json:"x402Support"`
	Active      bool           `json:"active"`
}

// registration reads a tokenURI: a data: URI, one of this site's own files, or an
// https URL (64 KiB at most).
func (g *Agents) registration(ctx context.Context, uri string) (*registrationFile, error) {
	var raw []byte
	switch {
	case strings.HasPrefix(uri, "data:application/json;base64,"):
		b, err := base64.StdEncoding.DecodeString(uri[len("data:application/json;base64,"):])
		if err != nil {
			return nil, err
		}
		raw = b
	case strings.HasPrefix(uri, "data:application/json,"):
		s, err := url.PathUnescape(uri[len("data:application/json,"):])
		if err != nil {
			return nil, err
		}
		raw = []byte(s)
	case strings.HasPrefix(uri, "https://"):
		pu, err := url.Parse(uri)
		if err != nil {
			return nil, err
		}
		if f, ok := g.Files[pu.Path]; ok && pu.Host == siteHost {
			raw = f.raw
			break
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, uri, nil)
		if err != nil {
			return nil, err
		}
		res, err := g.HTTP.Do(req)
		if err != nil {
			return nil, err
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			return nil, fmt.Errorf("HTTP %d", res.StatusCode)
		}
		raw, err = io.ReadAll(io.LimitReader(res.Body, 64<<10))
		if err != nil {
			return nil, err
		}
	default:
		return nil, fmt.Errorf("unsupported URI scheme")
	}
	var f registrationFile
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, err
	}
	return &f, nil
}

func (g *Agents) checkName(ctx context.Context, name string, network int64, wallet common.Address, id int64) *NameCheck {
	c := &NameCheck{Network: ensNetworkLabel[network]}
	if c.Network == "" {
		c.Network = fmt.Sprintf("chain %d", network)
	}
	r := g.ENS[network]
	if r == nil {
		c.Error = "names on this network are not resolved by this server"
		return c
	}
	if !asciiName(name) {
		c.Error = "not checked here: the name is not plain ASCII in ENS normal form"
		return c
	}
	addr, err := r.Addr(ctx, name)
	if err != nil {
		c.Error = "resolve address: " + err.Error()
		return c
	}
	c.Resolved = addr.Hex()
	rec, err := r.Text(ctx, name, g.ensip25Key(id))
	if err != nil {
		c.Error = "read ENSIP-25 record: " + err.Error()
		return c
	}
	c.ENSIP25 = rec == "1"
	c.Verified = addr == wallet && c.ENSIP25
	return c
}

func hasCapability(a AgentInfo, capability string) bool {
	for _, s := range a.Services {
		for _, c := range s.Capabilities {
			if strings.EqualFold(c, capability) {
				return true
			}
		}
	}
	return false
}

// ---------------------------------------------------------------- HTTP

func (a *APIServer) handleAgents(w http.ResponseWriter, r *http.Request) {
	if a.Agents == nil {
		writeErr(w, 404, "no agent registry configured for this chain")
		return
	}
	list, err := a.Agents.List(r.Context())
	if err != nil {
		writeErr(w, 502, err.Error())
		return
	}
	rest := strings.Trim(strings.TrimPrefix(r.URL.Path, "/v1/agents"), "/")
	if rest != "" {
		id, err := strconv.ParseInt(rest, 10, 64)
		if err != nil {
			writeErr(w, 400, "bad agentId")
			return
		}
		for _, ag := range list {
			if ag.AgentID == id {
				writeJSONCached(w, r, ag)
				return
			}
		}
		writeErr(w, 404, fmt.Sprintf("agent %d not registered", id))
		return
	}
	writeJSONCached(w, r, agentsPayload(a.Agents, list, r.URL.Query().Get("capability")))
}

func agentsPayload(g *Agents, list []AgentInfo, capability string) map[string]any {
	out := []AgentInfo{}
	for _, ag := range list {
		if capability == "" || hasCapability(ag, capability) {
			out = append(out, ag)
		}
	}
	return map[string]any{
		"registry": fmt.Sprintf("eip155:%d:%s", g.ChainID, g.Registry.Hex()),
		"agents":   out,
		"count":    len(out),
		"rule":     "a name is shown only when it resolves to the agent's wallet and carries agent-registration[<registry>][<agentId>] = \"1\" (ENSIP-25)",
	}
}
