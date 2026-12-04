package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
)

// Regression tests for reorg handling: only a canonical header with a different hash is
// a reorg. A lagging node, a failed or empty header read, a failed ancestor search, or an
// implausibly deep rollback must leave the index untouched.

func header(n int64, salt byte) *types.Header {
	return &types.Header{Number: big.NewInt(n), Difficulty: big.NewInt(0), Extra: []byte{salt}, Time: uint64(n)}
}

type reorgWorld struct {
	chain   *fakeChain
	ing     *Ingestor
	store   *Store
	head    int64
	headers map[int64]*types.Header // nil entry: the node returns null
	failAt  map[int64]bool          // the node returns an error
}

const reorgEscrow = "0x00000000000000000000000000000000000000E5"

// newReorgWorld stores tasks at blocks 100 and 200, block hashes for stored, and the
// cursor at cursor with hash stored[cursor].
func newReorgWorld(t *testing.T, cursor int64, stored map[int64]string) *reorgWorld {
	t.Helper()
	w := &reorgWorld{chain: newFakeChain(), headers: map[int64]*types.Header{}, failAt: map[int64]bool{}}
	w.chain.rpc["eth_blockNumber"] = func([]json.RawMessage) (any, error) { return hexutil.Uint64(w.head), nil }
	w.chain.rpc["eth_getBlockByNumber"] = func(p []json.RawMessage) (any, error) {
		var tag string
		_ = json.Unmarshal(p[0], &tag)
		n, _ := hexutil.DecodeBig(tag)
		if w.failAt[n.Int64()] {
			return nil, errors.New("upstream timeout")
		}
		if h := w.headers[n.Int64()]; h != nil {
			return h, nil
		}
		return nil, nil
	}
	s, err := OpenStore(filepath.Join(t.TempDir(), "i.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	esc := common.HexToAddress(reorgEscrow)
	tx, _ := s.db.Begin()
	for b, h := range stored {
		if err := s.PutBlockHash(tx, testChain, b, h); err != nil {
			t.Fatal(err)
		}
	}
	for id, b := range map[int64]int64{1: 100, 2: 200} {
		if _, err := tx.Exec(`INSERT INTO tasks(chain_id, escrow, task_id, policy_hash, buyer, seller, verifier, target,
			invariant_id, max_amount, deadline, version, created_tx, created_block, state)
			VALUES(?,?,?,'p','b','s','v','t','i','1',0,1,'0x',?,'Open')`, testChain, esc.Hex(), id, b); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.SetCursor(tx, testChain, esc.Hex(), cursor, stored[cursor]); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	ing, err := NewIngestor(w.chain.client(t), s, esc, common.HexToAddress("0x1"), testChain, 0, 200, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	w.ing, w.store = ing, s
	return w
}

func (w *reorgWorld) state(t *testing.T) string {
	t.Helper()
	cur, _, _ := w.store.Cursor(testChain, common.HexToAddress(reorgEscrow).Hex())
	tasks, _ := w.store.ListTasks(testChain)
	return fmt.Sprintf("cursor %d, %d tasks", cur, len(tasks))
}

func TestIngestNotAReorg(t *testing.T) {
	canon200 := header(200, 0)
	for _, c := range []struct {
		name, wantErr string
		setup         func(w *reorgWorld)
	}{
		{"lagging node", "lagging node", func(w *reorgWorld) { w.head = 190 }},
		{"header read fails", "cursor header 200", func(w *reorgWorld) { w.head = 210; w.failAt[200] = true }},
		{"header is null", "cursor header 200", func(w *reorgWorld) { w.head = 210 }},
		{"ancestor search read fails", "ancestor search", func(w *reorgWorld) {
			w.head = 210
			w.headers[200] = header(200, 9) // a different block at the cursor
			w.failAt[150] = true
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			w := newReorgWorld(t, 200, map[int64]string{100: "0xa", 150: "0xb", 200: canon200.Hash().Hex()})
			c.setup(w)
			before := w.state(t)
			err := w.ing.pollOnce(context.Background())
			if err == nil || !strings.Contains(err.Error(), c.wantErr) {
				t.Fatalf("err = %v, want %q", err, c.wantErr)
			}
			if after := w.state(t); after != before {
				t.Fatalf("index changed: %s → %s", before, after)
			}
		})
	}
}

func TestIngestRefusesDeepRollback(t *testing.T) {
	w := newReorgWorld(t, 5000, map[int64]string{100: "0xa", 5000: "0xc"})
	w.head = 5010
	w.headers[5000] = header(5000, 1)
	w.headers[100] = header(100, 1)
	before := w.state(t)
	if err := w.ing.pollOnce(context.Background()); err == nil || !strings.Contains(err.Error(), "refusing rollback") {
		t.Fatalf("err = %v", err)
	}
	if after := w.state(t); after != before {
		t.Fatalf("index changed: %s → %s", before, after)
	}
}

func TestIngestRollsBackARealReorg(t *testing.T) {
	canon150 := header(150, 0)
	w := newReorgWorld(t, 200, map[int64]string{100: "0xa", 150: canon150.Hash().Hex(), 200: "0xold"})
	w.head = 210
	w.headers[200] = header(200, 7)          // the chain replaced block 200
	w.headers[150] = canon150                // 150 is still canonical
	_ = w.ing.pollOnce(context.Background()) // the log fetch after the rollback fails on the fake; the rollback stands
	if got := w.state(t); got != "cursor 150, 1 tasks" {
		t.Fatalf("after a reorg at 200: %s, want cursor 150, 1 tasks", got)
	}
}
