package main

// Small helpers for read-only contract calls by ABI signature, shared by the agent and
// ENS name code. Only eth_call: nothing here signs.

import (
	"context"
	"fmt"
	"math/big"
	"strings"
	"sync"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

// Caller is the one method of ethclient.Client these helpers need (a fake in tests).
type Caller interface {
	CallContract(ctx context.Context, msg ethereum.CallMsg, block *big.Int) ([]byte, error)
}

var abiCache sync.Map // signature → abi.Method

// method parses "name(type,...)(type,...)" into an abi.Method.
func method(sig string) (abi.Method, error) {
	if m, ok := abiCache.Load(sig); ok {
		return m.(abi.Method), nil
	}
	open := strings.Index(sig, "(")
	mid := strings.Index(sig, ")(")
	if open < 0 || mid < 0 || !strings.HasSuffix(sig, ")") {
		return abi.Method{}, fmt.Errorf("bad signature %q", sig)
	}
	args := func(list string) (abi.Arguments, error) {
		var out abi.Arguments
		if list == "" {
			return out, nil
		}
		for _, t := range strings.Split(list, ",") {
			typ, err := abi.NewType(t, "", nil)
			if err != nil {
				return nil, err
			}
			out = append(out, abi.Argument{Type: typ})
		}
		return out, nil
	}
	in, err := args(sig[open+1 : mid])
	if err != nil {
		return abi.Method{}, err
	}
	out, err := args(sig[mid+2 : len(sig)-1])
	if err != nil {
		return abi.Method{}, err
	}
	m := abi.NewMethod(sig[:open], sig[:open], abi.Function, "view", false, false, in, out)
	abiCache.Store(sig, m)
	return m, nil
}

// callView calls sig on to with args and unpacks the outputs.
func callView(ctx context.Context, c Caller, to common.Address, sig string, args ...any) ([]any, error) {
	m, err := method(sig)
	if err != nil {
		return nil, err
	}
	in, err := m.Inputs.Pack(args...)
	if err != nil {
		return nil, err
	}
	out, err := c.CallContract(ctx, ethereum.CallMsg{To: &to, Data: append(append([]byte{}, m.ID...), in...)}, nil)
	if err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%s: empty result (no contract at %s?)", m.Name, to.Hex())
	}
	return m.Outputs.Unpack(out)
}

// namehash is ENS's EIP-137 namehash of an already-normalized name.
func namehash(name string) common.Hash {
	var node common.Hash
	if name == "" {
		return node
	}
	labels := strings.Split(name, ".")
	for i := len(labels) - 1; i >= 0; i-- {
		node = crypto.Keccak256Hash(node[:], crypto.Keccak256([]byte(labels[i])))
	}
	return node
}

// dnsEncode is the DNS wire form ENSIP-10 resolvers take.
func dnsEncode(name string) []byte {
	var out []byte
	for _, l := range strings.Split(name, ".") {
		out = append(out, byte(len(l)))
		out = append(out, l...)
	}
	return append(out, 0)
}

// erc7930 is the interoperable address (EVM form) ENSIP-25 keys use.
func erc7930(chainID int64, addr common.Address) string {
	ref := new(big.Int).SetInt64(chainID).Bytes()
	return fmt.Sprintf("0x00010000%02x%x14%x", len(ref), ref, addr.Bytes())
}

// asciiName accepts names that are already in ENS normal form and ASCII only; anything
// else is left to a full ENSIP-15 normalizer (the browser).
func asciiName(name string) bool {
	if name == "" || len(name) > 255 || strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".") || strings.Contains(name, "..") {
		return false
	}
	for _, r := range name {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-' || r == '.' || r == '_') {
			return false
		}
	}
	return true
}
