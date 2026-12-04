package main

import (
	"context"
	"fmt"
	"log"
	"math/big"
	"sort"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/ethclient"

	escbind "proof402.dev/indexer/bindings/escrow"
	verbind "proof402.dev/indexer/bindings/verifier"
)

// Ingestor is a derived event store: it observes escrow + verifier events and
// persists an idempotent, reorg-aware view. It has no settlement authority.
type Ingestor struct {
	Client   *ethclient.Client
	Store    *Store
	Escrow   common.Address
	Verifier common.Address
	ChainID  int64
	From     uint64
	Chunk    uint64
	Poll     time.Duration

	esc *escbind.Proof402EscrowFilterer
	ver *verbind.VaultExploitVerifierFilterer

	// mu guards the observed chain state. A poll publishes head AND cursor
	// together, only once it has finished: publishing the head at the start of a
	// poll made a perfectly healthy indexer report itself as "blocks behind"
	// while a slow eth_getLogs was still in flight.
	mu         sync.RWMutex
	head       uint64
	cursor     uint64
	advancedAt time.Time // when the cursor last moved
	polledAt   time.Time // when a poll last completed (any outcome)

	// OnPublish, if set, runs after every completed poll (outside the lock).
	// changed reports that the stored view changed: events applied or rolled back.
	OnPublish func(changed bool)
}

// IngestorState is a consistent snapshot of what the indexer has observed.
type IngestorState struct {
	Head       uint64
	Cursor     uint64
	AdvancedAt time.Time
	PolledAt   time.Time
}

// Snapshot returns the last completed poll's view, so readers can never see a
// head that the cursor has not had a chance to reach yet.
func (ing *Ingestor) Snapshot() IngestorState {
	ing.mu.RLock()
	defer ing.mu.RUnlock()
	return IngestorState{Head: ing.head, Cursor: ing.cursor, AdvancedAt: ing.advancedAt, PolledAt: ing.polledAt}
}

// publish records the outcome of a completed poll.
func (ing *Ingestor) publish(head, cursor uint64, advanced, changed bool) {
	ing.mu.Lock()
	ing.head = head
	ing.cursor = cursor
	ing.polledAt = time.Now()
	if advanced {
		ing.advancedAt = ing.polledAt
	}
	ing.mu.Unlock()
	if ing.OnPublish != nil {
		ing.OnPublish(changed)
	}
}

func NewIngestor(client *ethclient.Client, store *Store, escrow, verifier common.Address, chainID int64, from uint64, chunk uint64, poll time.Duration) (*Ingestor, error) {
	esc, err := escbind.NewProof402EscrowFilterer(escrow, client)
	if err != nil {
		return nil, err
	}
	ver, err := verbind.NewVaultExploitVerifierFilterer(verifier, client)
	if err != nil {
		return nil, err
	}
	return &Ingestor{
		Client: client, Store: store, Escrow: escrow, Verifier: verifier,
		ChainID: chainID, From: from, Chunk: chunk, Poll: poll,
		esc: esc, ver: ver,
	}, nil
}

func (ing *Ingestor) Run(ctx context.Context) error {
	tick := time.NewTicker(ing.Poll)
	defer tick.Stop()
	ing.catchUp(ctx)
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
			ing.catchUp(ctx)
		}
	}
}

// catchUp polls repeatedly while the cursor is more than one chunk behind head,
// so a cold start or a rescan reaches the tip in minutes rather than hours.
func (ing *Ingestor) catchUp(ctx context.Context) {
	for i := 0; i < 2000 && ctx.Err() == nil; i++ {
		if err := ing.pollOnce(ctx); err != nil {
			log.Printf("[ingest] poll: %v", err)
			return
		}
		s := ing.Snapshot()
		if s.Head <= s.Cursor+ing.Chunk {
			return
		}
	}
}

type sandboxInfo struct {
	Sandbox string
	Pre     string
	Post    string
}

func (ing *Ingestor) pollOnce(ctx context.Context) error {
	rolledBack := false
	head, err := ing.Client.BlockNumber(ctx)
	if err != nil {
		return err
	}

	cursor, curHash, err := ing.Store.Cursor(ing.ChainID, ing.Escrow.Hex())
	if err != nil {
		return err
	}

	// ---- reorg detection: cursor hash must still be canonical ---------------
	if cursor >= 0 && curHash != "" {
		// A lagging RPC node (cursor above its head) or a failed header fetch is NOT a
		// reorg: retry next poll. Only a canonical header with a different hash is.
		if uint64(cursor) > head {
			return fmt.Errorf("rpc head %d is behind cursor %d (lagging node); retrying", head, cursor)
		}
		h, err := ing.Client.HeaderByNumber(ctx, big.NewInt(cursor))
		if err != nil {
			return fmt.Errorf("cursor header %d: %w", cursor, err)
		}
		if h == nil {
			return fmt.Errorf("cursor header %d: empty response", cursor)
		}
		if h.Hash().Hex() != curHash {
			ancestor, err := ing.findAncestor(ctx, cursor)
			if err != nil {
				return err
			}
			if cursor-ancestor > maxReorgDepth {
				return fmt.Errorf("refusing rollback of %d blocks (%d → %d): deeper than any expected reorg; check the RPC", cursor-ancestor, cursor, ancestor)
			}
			dropped, err := ing.Store.RollbackTo(ing.ChainID, ing.Escrow.Hex(), ancestor)
			if err != nil {
				return err
			}
			cursor = ancestor
			rolledBack = true
			log.Printf("[ingest] reorg detected: rolled back above block %d (%d attempt rows dropped)", ancestor, dropped)
		}
	}

	// ---- bounded range fetch -----------------------------------------------
	from := uint64(cursor + 1)
	if cursor < 0 {
		from = ing.From
	}
	if from < ing.From {
		from = ing.From
	}
	if head < from {
		curU := uint64(0)
		if cursor > 0 {
			curU = uint64(cursor)
		}
		ing.publish(head, curU, false, rolledBack)
		return nil
	}
	to := from + ing.Chunk - 1
	if to > head {
		to = head
	}

	query := ethereum.FilterQuery{
		FromBlock: new(big.Int).SetUint64(from),
		ToBlock:   new(big.Int).SetUint64(to),
		Addresses: []common.Address{ing.Escrow, ing.Verifier},
	}
	logs, err := ing.Client.FilterLogs(ctx, query)
	if err != nil {
		return err
	}
	sort.SliceStable(logs, func(i, j int) bool {
		if logs[i].BlockNumber != logs[j].BlockNumber {
			return logs[i].BlockNumber < logs[j].BlockNumber
		}
		if logs[i].TxIndex != logs[j].TxIndex {
			return logs[i].TxIndex < logs[j].TxIndex
		}
		return logs[i].Index < logs[j].Index
	})

	// ---- apply atomically with the new cursor ------------------------------
	dbtx, err := ing.Store.db.Begin()
	if err != nil {
		return err
	}
	defer dbtx.Rollback()

	// SandboxAttempt (verifier) is emitted INSIDE submitEvidence, before the
	// escrow's EvidenceSubmitted in the same transaction — buffer by tx hash and
	// attach when the attempt row is written.
	pending := map[string]sandboxInfo{}

	escHex := ing.Escrow.Hex()
	for _, lg := range logs {
		switch lg.Address {
		case ing.Verifier:
			if sa, err := ing.ver.ParseSandboxAttempt(lg); err == nil {
				pending[lg.TxHash.Hex()] = sandboxInfo{
					Sandbox: sa.Sandbox.Hex(),
					Pre:     sa.PreBalance.String(),
					Post:    sa.PostBalance.String(),
				}
				if err := ing.Store.PutBlockHash(dbtx, ing.ChainID, int64(lg.BlockNumber), lg.BlockHash.Hex()); err != nil {
					return err
				}
			}
		case ing.Escrow:
			if tc, err := ing.esc.ParseTaskCreated(lg); err == nil {
				p := tc.Policy
				_, err := dbtx.Exec(`INSERT OR IGNORE INTO tasks(
					chain_id, escrow, task_id, policy_hash, buyer, seller, verifier, target,
					invariant_id, max_amount, deadline, version, created_tx, created_block, state)
					VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'Open')`,
					ing.ChainID, escHex, tc.TaskId.Int64(), fmt.Sprintf("0x%x", tc.PolicyHash),
					p.Buyer.Hex(), p.Seller.Hex(), p.Verifier.Hex(), p.Target.Hex(),
					fmt.Sprintf("0x%x", p.InvariantId), p.MaxAmount.String(),
					p.Deadline, p.Version, lg.TxHash.Hex(), int64(lg.BlockNumber))
				if err != nil {
					return err
				}
				if err := ing.Store.PutBlockHash(dbtx, ing.ChainID, int64(lg.BlockNumber), lg.BlockHash.Hex()); err != nil {
					return err
				}
			} else if ev, err := ing.esc.ParseEvidenceSubmitted(lg); err == nil {
				info, hasSandbox := pending[lg.TxHash.Hex()]
				var sbx, pre, post *string
				if hasSandbox {
					sbx, pre, post = &info.Sandbox, &info.Pre, &info.Post
				}
				_, err := dbtx.Exec(`INSERT OR IGNORE INTO attempts(
					chain_id, tx_hash, log_index, escrow, task_id, attempt, evidence_hash, passed,
					block_number, sandbox, pre_balance, post_balance)
					VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
					ing.ChainID, lg.TxHash.Hex(), int64(lg.Index), escHex, ev.TaskId.Int64(),
					ev.Attempt.Int64(), fmt.Sprintf("0x%x", ev.EvidenceHash), boolInt(ev.Passed),
					int64(lg.BlockNumber), sbx, pre, post)
				if err != nil {
					return err
				}
				if err := ing.Store.PutBlockHash(dbtx, ing.ChainID, int64(lg.BlockNumber), lg.BlockHash.Hex()); err != nil {
					return err
				}
			} else if cp, err := ing.esc.ParseTaskCaptured(lg); err == nil {
				_, err := dbtx.Exec(`UPDATE tasks SET state='Captured', terminal_tx=?, terminal_block=?, payout=?, fee=?
					WHERE chain_id=? AND escrow=? AND task_id=? AND state='Open'`,
					lg.TxHash.Hex(), int64(lg.BlockNumber), cp.Payout.String(), cp.Fee.String(),
					ing.ChainID, escHex, cp.TaskId.Int64())
				if err != nil {
					return err
				}
			} else if rc, err := ing.esc.ParseTaskReclaimed(lg); err == nil {
				_, err := dbtx.Exec(`UPDATE tasks SET state='Reclaimed', terminal_tx=?, terminal_block=?, refunded=?
					WHERE chain_id=? AND escrow=? AND task_id=? AND state='Open'`,
					lg.TxHash.Hex(), int64(lg.BlockNumber), rc.Amount.String(),
					ing.ChainID, escHex, rc.TaskId.Int64())
				if err != nil {
					return err
				}
			} else if vd, err := ing.esc.ParseTaskVoided(lg); err == nil {
				_, err := dbtx.Exec(`UPDATE tasks SET state='Voided', terminal_tx=?, terminal_block=?, refunded=?
					WHERE chain_id=? AND escrow=? AND task_id=? AND state='Open'`,
					lg.TxHash.Hex(), int64(lg.BlockNumber), vd.Amount.String(),
					ing.ChainID, escHex, vd.TaskId.Int64())
				if err != nil {
					return err
				}
			}
		}
	}

	// cursor advances to `to`, with its hash recorded for reorg verification
	toBlock, err := ing.Client.HeaderByNumber(ctx, big.NewInt(int64(to)))
	if err != nil {
		return err
	}
	if err := ing.Store.PutBlockHash(dbtx, ing.ChainID, int64(to), toBlock.Hash().Hex()); err != nil {
		return err
	}
	if err := ing.Store.SetCursor(dbtx, ing.ChainID, escHex, int64(to), toBlock.Hash().Hex()); err != nil {
		return err
	}
	if err := dbtx.Commit(); err != nil {
		return err
	}
	ing.publish(head, to, true, rolledBack || len(logs) > 0)
	return nil
}

// findAncestor walks processed block hashes downward until one is still on the
// canonical chain. Honest fallback: rescan from the deployment floor.
func (ing *Ingestor) findAncestor(ctx context.Context, from int64) (int64, error) {
	hashes, err := ing.Store.BlockHashesDesc(ing.ChainID, from)
	if err != nil {
		return int64(ing.From), err
	}
	for _, h := range hashes {
		if h.Number < int64(ing.From) {
			break
		}
		b, err := ing.Client.HeaderByNumber(ctx, big.NewInt(h.Number))
		if err != nil || b == nil {
			return 0, fmt.Errorf("ancestor search at %d: %v (aborting; no rollback on a failed read)", h.Number, err)
		}
		if b.Hash().Hex() == h.Hash {
			return h.Number, nil
		}
	}
	return int64(ing.From), nil
}

// maxReorgDepth bounds any automatic rollback. Base Sepolia reorgs are a few
// blocks; anything deeper means a bad RPC answer, and wiping evidence on it is worse
// than pausing ingestion.
const maxReorgDepth = 1000

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
