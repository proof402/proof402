package main

import (
	"bytes"
	"fmt"
	"math/big"
	"math/rand/v2"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

// The C policy hash (native/) must agree with go-ethereum's ABI encoder and Keccak on
// random inputs, including every sponge block boundary. Skipped when no C compiler.
func nativeBinary(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("cc"); err != nil {
		t.Skip("no C compiler")
	}
	out := filepath.Join(t.TempDir(), "proof402-hash")
	src := "../native"
	cmd := exec.Command("cc", "-std=c11", "-O2", "-o", out, src+"/proof402_hash.c", src+"/keccak.c", src+"/policy.c")
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build native: %v\n%s", err, b)
	}
	return out
}

func runNative(t *testing.T, bin, mode, input string) []string {
	t.Helper()
	cmd := exec.Command(bin, mode)
	cmd.Stdin = strings.NewReader(input)
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, os.Stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("%s: %v", mode, err)
	}
	return strings.Split(strings.TrimRight(out.String(), "\n"), "\n")
}

func TestNativeKeccakMatchesGo(t *testing.T) {
	bin := nativeBinary(t)
	r := rand.New(rand.NewPCG(1, 2))
	var in strings.Builder
	var want []string
	lens := []int{0, 1, 31, 32, 135, 136, 137, 271, 272, 273, 1000}
	for range 200 {
		lens = append(lens, r.IntN(1500))
	}
	for _, n := range lens {
		b := make([]byte, n)
		for i := range b {
			b[i] = byte(r.Uint32())
		}
		fmt.Fprintf(&in, "0x%x\n", b)
		want = append(want, crypto.Keccak256Hash(b).Hex())
	}
	got := runNative(t, bin, "--keccak", in.String())
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("len %d: C %s, Go %s", lens[i], got[i], want[i])
		}
	}
}

func TestNativePolicyHashMatchesGo(t *testing.T) {
	bin := nativeBinary(t)
	tupleTy, _ := abi.NewType("tuple", "", []abi.ArgumentMarshaling{
		{Name: "version", Type: "uint16"}, {Name: "chainId", Type: "uint64"},
		{Name: "buyer", Type: "address"}, {Name: "seller", Type: "address"},
		{Name: "verifier", Type: "address"}, {Name: "target", Type: "address"},
		{Name: "invariantId", Type: "bytes32"}, {Name: "maxAmount", Type: "uint256"},
		{Name: "deadline", Type: "uint64"}, {Name: "salt", Type: "uint256"},
	})
	type policy struct {
		Version                         uint16
		ChainId                         uint64
		Buyer, Seller, Verifier, Target common.Address
		InvariantId                     [32]byte
		MaxAmount                       *big.Int
		Deadline                        uint64
		Salt                            *big.Int
	}
	r := rand.New(rand.NewPCG(3, 4))
	rnd := func(n int) []byte {
		b := make([]byte, n)
		for i := range b {
			b[i] = byte(r.Uint32())
		}
		return b
	}
	var in strings.Builder
	var want []string
	for i := range 300 {
		p := policy{Version: uint16(r.Uint32()), ChainId: r.Uint64(), Deadline: r.Uint64(),
			Buyer: common.BytesToAddress(rnd(20)), Seller: common.BytesToAddress(rnd(20)),
			Verifier: common.BytesToAddress(rnd(20)), Target: common.BytesToAddress(rnd(20)),
			MaxAmount: new(big.Int).SetBytes(rnd(r.IntN(33))), Salt: new(big.Int).SetBytes(rnd(r.IntN(33)))}
		copy(p.InvariantId[:], rnd(32))
		enc, err := abi.Arguments{{Type: tupleTy}}.Pack(p)
		if err != nil {
			t.Fatal(err)
		}
		want = append(want, crypto.Keccak256Hash(enc).Hex())
		// Alternate decimal and hex spellings of the integers.
		num := func(x *big.Int) string {
			if i%2 == 0 {
				return x.String()
			}
			return "0x" + x.Text(16)
		}
		fmt.Fprintf(&in, "%d %s %s %s %s %s 0x%x %s %d %s\n", p.Version, num(new(big.Int).SetUint64(p.ChainId)),
			strings.ToLower(p.Buyer.Hex()), p.Seller.Hex(), p.Verifier.Hex(), p.Target.Hex(),
			p.InvariantId, num(p.MaxAmount), p.Deadline, num(p.Salt))
	}
	got := runNative(t, bin, "--batch", in.String())
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("policy %d: C %s, Go %s", i, got[i], want[i])
		}
	}
}
