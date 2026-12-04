package main

// ENS name resolution through the Universal Resolver, with CCIP-Read (EIP-3668).
//
// One code path covers every kind of name the site shows: ENSv1 .eth names, ENSv2
// names, and L2 names such as Basenames (whose L1 resolver answers with an
// OffchainLookup). The resolver is given ENS's public batch gateway explicitly
// (resolveWithGateways), so the client side of CCIP-Read is a plain HTTP POST.

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/rpc"
)

// UniversalResolver is ENS's resolver entry point (same address on mainnet and Sepolia).
var UniversalResolver = common.HexToAddress("0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe")

var ensGateways = []string{"https://ccip-v3.ens.xyz"}

var offchainLookup = func() abi.Arguments {
	mk := func(t string) abi.Argument { ty, _ := abi.NewType(t, "", nil); return abi.Argument{Type: ty} }
	return abi.Arguments{mk("address"), mk("string[]"), mk("bytes"), mk("bytes4"), mk("bytes")}
}()

var offchainLookupID = []byte{0x55, 0x6f, 0x18, 0x30} // OffchainLookup(address,string[],bytes,bytes4,bytes)

type ENSResolver struct {
	Client Caller
	HTTP   *http.Client
}

func NewENSResolver(c Caller) *ENSResolver {
	return &ENSResolver{Client: c, HTTP: &http.Client{Timeout: 10 * time.Second}}
}

// revertData extracts the revert payload from an eth_call error.
func revertData(err error) ([]byte, bool) {
	var de rpc.DataError
	if !errors.As(err, &de) {
		return nil, false
	}
	s, ok := de.ErrorData().(string)
	if !ok {
		return nil, false
	}
	b, err := hex.DecodeString(strings.TrimPrefix(s, "0x"))
	return b, err == nil
}

// call performs an eth_call and follows up to four CCIP-Read rounds.
func (r *ENSResolver) call(ctx context.Context, to common.Address, data []byte) ([]byte, error) {
	for round := 0; round < 5; round++ {
		out, err := r.Client.CallContract(ctx, ethereum.CallMsg{To: &to, Data: data}, nil)
		if err == nil {
			return out, nil
		}
		rd, ok := revertData(err)
		if !ok || len(rd) < 4 || !bytes.Equal(rd[:4], offchainLookupID) || round == 4 {
			return nil, err
		}
		vals, uerr := offchainLookup.Unpack(rd[4:])
		if uerr != nil {
			return nil, fmt.Errorf("OffchainLookup: %v", uerr)
		}
		sender := vals[0].(common.Address)
		urls := vals[1].([]string)
		callData := vals[2].([]byte)
		callback := vals[3].([4]byte)
		extra := vals[4].([]byte)
		if sender != to {
			return nil, errors.New("OffchainLookup sender is not the called contract")
		}
		resp, ferr := r.fetch(ctx, sender, urls, callData)
		if ferr != nil {
			return nil, ferr
		}
		bytesTy, _ := abi.NewType("bytes", "", nil)
		args, _ := abi.Arguments{{Type: bytesTy}, {Type: bytesTy}}.Pack(resp, extra)
		data = append(callback[:], args...)
	}
	return nil, errors.New("too many CCIP-Read rounds")
}

// fetch asks each gateway URL in turn (EIP-3668: GET when the URL has {data}, else POST).
func (r *ENSResolver) fetch(ctx context.Context, sender common.Address, urls []string, data []byte) ([]byte, error) {
	var last error = errors.New("no usable gateway")
	for _, u := range urls {
		if !strings.HasPrefix(u, "https://") {
			continue // e.g. "x-batch-gateway:true": the explicit gateway above is tried first
		}
		dataHex := "0x" + hex.EncodeToString(data)
		var req *http.Request
		var err error
		if strings.Contains(u, "{data}") {
			u = strings.ReplaceAll(strings.ReplaceAll(u, "{sender}", strings.ToLower(sender.Hex())), "{data}", dataHex)
			req, err = http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		} else {
			u = strings.ReplaceAll(u, "{sender}", strings.ToLower(sender.Hex()))
			body, _ := json.Marshal(map[string]string{"sender": strings.ToLower(sender.Hex()), "data": dataHex})
			req, err = http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(body))
			if req != nil {
				req.Header.Set("Content-Type", "application/json")
			}
		}
		if err != nil {
			last = err
			continue
		}
		res, err := r.HTTP.Do(req)
		if err != nil {
			last = err
			continue
		}
		b, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
		res.Body.Close()
		if res.StatusCode >= 400 {
			last = fmt.Errorf("gateway %s: HTTP %d", u, res.StatusCode)
			if res.StatusCode >= 500 {
				continue
			}
			return nil, last
		}
		var out struct {
			Data string `json:"data"`
		}
		if err := json.Unmarshal(b, &out); err != nil {
			last = fmt.Errorf("gateway %s: %v", u, err)
			continue
		}
		return hex.DecodeString(strings.TrimPrefix(out.Data, "0x"))
	}
	return nil, last
}

// Resolve asks the Universal Resolver for one record call (addr, text, …) on name and
// returns the resolver's ABI-encoded answer.
func (r *ENSResolver) Resolve(ctx context.Context, name string, record []byte) ([]byte, error) {
	m, err := method("resolveWithGateways(bytes,bytes,string[])(bytes,address)")
	if err != nil {
		return nil, err
	}
	in, err := m.Inputs.Pack(dnsEncode(name), record, ensGateways)
	if err != nil {
		return nil, err
	}
	out, err := r.call(ctx, UniversalResolver, append(append([]byte{}, m.ID...), in...))
	if err != nil {
		return nil, err
	}
	vals, err := m.Outputs.Unpack(out)
	if err != nil {
		return nil, err
	}
	return vals[0].([]byte), nil
}

// Addr returns the name's Ethereum address (coin type 60).
func (r *ENSResolver) Addr(ctx context.Context, name string) (common.Address, error) {
	m, _ := method("addr(bytes32)(address)")
	node := namehash(name)
	in, _ := m.Inputs.Pack(node)
	out, err := r.Resolve(ctx, name, append(append([]byte{}, m.ID...), in...))
	if err != nil {
		return common.Address{}, err
	}
	vals, err := m.Outputs.Unpack(out)
	if err != nil {
		return common.Address{}, err
	}
	return vals[0].(common.Address), nil
}

// Text returns one text record of the name.
func (r *ENSResolver) Text(ctx context.Context, name, key string) (string, error) {
	m, _ := method("text(bytes32,string)(string)")
	in, _ := m.Inputs.Pack(namehash(name), key)
	out, err := r.Resolve(ctx, name, append(append([]byte{}, m.ID...), in...))
	if err != nil {
		return "", err
	}
	vals, err := m.Outputs.Unpack(out)
	if err != nil {
		return "", err
	}
	return vals[0].(string), nil
}
