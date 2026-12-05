// Proof402 evidence indexer — a read-only derived view of the escrow's events.
//
// The contracts are the settlement authority; this service only observes, stores
// idempotently, and serves queries + canonical receipts. It never writes to the
// chain and never has settlement authority.
//
// Usage:
//
//	go run . -rpc http://127.0.0.1:8545 \
//	         -escrow 0x… -verifier 0x… -chain 31337 -from 0 \
//	         -db runtime/indexer.db -listen 127.0.0.1:8787
package main

import (
	"context"
	"crypto/rand"
	"flag"
	"fmt"
	"log"
	"math/big"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/ethclient"

	verbind "proof402.dev/indexer/bindings/verifier"
)

func main() {
	var (
		rpc      = flag.String("rpc", "http://127.0.0.1:8545", "JSON-RPC endpoint")
		escrow   = flag.String("escrow", "", "Proof402Escrow address")
		verifier = flag.String("verifier", "", "VaultExploitVerifier address")
		chain    = flag.Int64("chain", 31337, "chain id")
		from     = flag.Uint64("from", 0, "deployment block (ingestion floor)")
		chunk    = flag.Uint64("chunk", 200, "max blocks per poll (public RPCs cap eth_getLogs ranges; sepolia.base.org allows 200)")
		dbPath   = flag.String("db", "runtime/indexer.db", "SQLite path")
		listen   = flag.String("listen", "127.0.0.1:8787", "HTTP listen address")
		attacker = flag.String("attacker-key", "", "demo attacker private key for /v1/heist (or PROOF402_INDEXER_ATTACKER_KEY env); empty disables the endpoint")
		poll     = flag.Duration("poll", 2*time.Second, "poll interval")
		explorer = flag.String("explorer", "https://sepolia.basescan.org", "explorer base URL for receipts")
		static   = flag.String("static", "", "serve the built inspector from this dir (public deploy)")
		simDir   = flag.String("sim", "", "serve simulator output under /sim/ from this dir")
		guarded  = flag.Bool("guard", false, "rate-limit /v1/heist for public exposure")
		x402Up   = flag.String("x402-upstream", "", "proxy /x402 to this x402 seller base URL (e.g. http://proof402-loop.internal:8402)")
		coolDown = flag.Duration("heist-cooldown", 20*time.Second, "min gap between one client's heist attempts")
		perHour  = flag.Int("heist-per-hour", 8, "heist attempts per client per hour")
		dailyCap = flag.Int("heist-daily-cap", 300, "heist attempts per UTC day, all clients")
		gasFloor = flag.Float64("heist-gas-floor-eth", 0.0003, "refuse heists below this attacker ETH balance")
		agentReg = flag.String("agent-registry", "", "ERC-8004 agent registry on this chain, for /v1/agents (empty = off)")
		ethRPC   = flag.String("eth-rpc", "https://ethereum-rpc.publicnode.com", "Ethereum mainnet RPC for ENS names (empty = off)")
		sepRPC   = flag.String("sepolia-rpc", "https://ethereum-sepolia-rpc.publicnode.com", "Sepolia RPC for ENS names on Sepolia (empty = off)")
	)
	var previous previousFlag
	flag.Var(&previous, "previous-escrow", "an earlier escrow on this chain and its deployment block, as 0x…@block; repeatable. Its tasks stay indexed and readable")
	flag.Parse()

	if *escrow == "" || *verifier == "" {
		fmt.Fprintln(os.Stderr, "-escrow and -verifier are required (see deployments/*.json)")
		flag.Usage()
		os.Exit(2)
	}

	client, err := ethclient.Dial(*rpc)
	if err != nil {
		log.Fatalf("dial rpc: %v", err)
	}

	store, err := OpenStore(*dbPath)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}
	defer store.Close()

	escAddr := common.HexToAddress(*escrow)
	verAddr := common.HexToAddress(*verifier)

	ing, err := NewIngestor(client, store, escAddr, verAddr, *chain, *from, *chunk, *poll)
	if err != nil {
		log.Fatalf("ingestor: %v", err)
	}

	// Earlier escrows: still indexed (open tasks there can still settle), polled less often.
	var olds []*Ingestor
	for _, p := range previous {
		o, err := NewIngestor(client, store, p.addr, verAddr, *chain, p.from, *chunk, max(5*(*poll), 20*time.Second))
		if err != nil {
			log.Fatalf("ingestor for previous escrow %s: %v", p.addr.Hex(), err)
		}
		olds = append(olds, o)
	}

	// verifier version read from the chain (display metadata only)
	verVersion := "unknown"
	if vc, err := verbind.NewVaultExploitVerifier(verAddr, client); err == nil {
		if v, err := vc.VerifierVersion(nil); err == nil {
			verVersion = v
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	keyHex := *attacker
	if keyHex == "" {
		keyHex = os.Getenv("PROOF402_INDEXER_ATTACKER_KEY")
	}
	var heist *HeistServer
	if keyHex != "" {
		h, err := NewHeistServer(client, escAddr, verAddr, *chain, *explorer, keyHex)
		if err != nil {
			log.Printf("[heist] disabled: %v", err)
		} else {
			heist = h
			fmt.Printf("proof402-indexer: heist endpoint armed (attacker %s)\n", h.AttackerAddr.Hex())
		}
	}

	api := &APIServer{
		Store:           store,
		Ingestor:        ing,
		ChainID:         *chain,
		EscrowHex:       escAddr.Hex(),
		PreviousEscrows: previous.hexes(),
		VerifierVersion: verVersion,
		VerifierHex:     verAddr.Hex(),
		Explorer:        *explorer,
		Heist:           heist,
		StaticDir:       *static,
		SimDir:          *simDir,
		X402Upstream:    *x402Up,
	}
	// Signed answers: the seed comes from PROOF402_SIGNING_SEED (128 hex characters). Without
	// it the server signs with a key made at start-up, which no one can pin: fine locally.
	seedHex := os.Getenv("PROOF402_SIGNING_SEED")
	var seed []byte
	if seedHex != "" {
		if seed, err = ParseSeed(seedHex); err != nil {
			log.Fatalf("%v", err)
		}
	} else {
		seed = make([]byte, 64)
		for {
			if _, err := rand.Read(seed); err != nil {
				log.Fatalf("signing seed: %v", err)
			}
			if api.Signer, err = NewSigner(seed); err == nil {
				break
			}
		}
		fmt.Println("proof402-indexer: PROOF402_SIGNING_SEED unset; signing with a key made at start-up")
	}
	if api.Signer == nil {
		if api.Signer, err = NewSigner(seed); err != nil {
			log.Fatalf("signer: %v", err)
		}
	}
	fmt.Printf("proof402-indexer: answers signed by %s (key id %s, secp256k1 + ML-DSA-65)\n", api.Signer.Address.Hex(), api.Signer.KeyID)

	if *agentReg != "" {
		api.Agents = &Agents{Registry: common.HexToAddress(*agentReg), ChainID: *chain, Chain: client,
			ENS: map[int64]*ENSResolver{}, HTTP: publicHTTPClient(8 * time.Second)}
		for id, u := range map[int64]string{1: *ethRPC, 11155111: *sepRPC} {
			if u == "" {
				continue
			}
			if c, err := ethclient.Dial(u); err == nil {
				api.Agents.ENS[id] = NewENSResolver(c)
			}
		}
	}
	if *guarded {
		floor, _ := new(big.Float).Mul(big.NewFloat(*gasFloor), big.NewFloat(1e18)).Int(nil)
		api.Guard = NewHeistGuard(*coolDown, *perHour, *dailyCap, floor)
		fmt.Printf("proof402-indexer: heist guard on (cooldown %s, %d/h per client, %d/day, floor %.4f ETH)\n",
			*coolDown, *perHour, *dailyCap, *gasFloor)
	}
	fmt.Printf("proof402-indexer: chain=%d escrow=%s verifier=%s rpc=%s verifierVersion=%s\n",
		*chain, escAddr.Hex(), verAddr.Hex(), *rpc, verVersion)
	// Live push: every completed poll is published to /v1/stream subscribers.
	api.Hub = NewHub()
	ing.OnPublish = func(changed bool) { api.Hub.Publish(api.healthPayload(), changed) }
	for _, o := range olds {
		go func() {
			if err := o.Run(ctx); err != nil {
				log.Printf("[ingest] previous escrow %s: %v", o.Escrow.Hex(), err)
			}
		}()
	}
	go func() {
		if err := ing.Run(ctx); err != nil {
			log.Printf("[ingest] stopped: %v", err)
		}
	}()
	serve(*listen, api.Handler())
}

// previousFlag collects -previous-escrow 0x…@block values.
type previousEscrow struct {
	addr common.Address
	from uint64
}
type previousFlag []previousEscrow

func (f *previousFlag) String() string { return strings.Join(f.hexes(), ",") }

func (f *previousFlag) Set(v string) error {
	a, b, ok := strings.Cut(v, "@")
	if !ok || !common.IsHexAddress(a) {
		return fmt.Errorf("want 0x<address>@<block>, got %q", v)
	}
	from, err := strconv.ParseUint(b, 10, 64)
	if err != nil {
		return fmt.Errorf("bad block in %q: %v", v, err)
	}
	*f = append(*f, previousEscrow{common.HexToAddress(a), from})
	return nil
}

func (f previousFlag) hexes() []string {
	out := make([]string, len(f))
	for i, p := range f {
		out[i] = p.addr.Hex()
	}
	return out
}
