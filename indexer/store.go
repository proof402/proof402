package main

import (
	"database/sql"
	"fmt"

	_ "modernc.org/sqlite" // registers the "sqlite" driver (pure Go, no cgo)
)

// Store is the derived live-data store. The contracts are the settlement
// authority; this store is a query view that must survive restarts, replays,
// and reorgs without ever duplicating or inventing evidence.
type Store struct {
	db *sql.DB
}

func OpenStore(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)")
	if err != nil {
		return nil, err
	}
	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) migrate() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS tasks(
			chain_id    INTEGER NOT NULL,
			escrow      TEXT    NOT NULL,
			task_id     INTEGER NOT NULL,
			policy_hash TEXT    NOT NULL,
			buyer       TEXT    NOT NULL,
			seller      TEXT    NOT NULL,
			verifier    TEXT    NOT NULL,
			target      TEXT    NOT NULL,
			invariant_id TEXT   NOT NULL,
			max_amount  TEXT    NOT NULL,
			deadline    INTEGER NOT NULL,
			version     INTEGER NOT NULL,
			created_tx  TEXT    NOT NULL,
			created_block INTEGER NOT NULL,
			state       TEXT    NOT NULL DEFAULT 'Open',
			terminal_tx TEXT,
			terminal_block INTEGER,
			payout      TEXT,
			fee         TEXT,
			refunded    TEXT,
			PRIMARY KEY (chain_id, escrow, task_id)
		)`,
		`CREATE TABLE IF NOT EXISTS attempts(
			chain_id    INTEGER NOT NULL,
			tx_hash     TEXT    NOT NULL,
			log_index   INTEGER NOT NULL,
			escrow      TEXT    NOT NULL,
			task_id     INTEGER NOT NULL,
			attempt     INTEGER NOT NULL,
			evidence_hash TEXT  NOT NULL,
			passed      INTEGER NOT NULL,
			block_number INTEGER NOT NULL,
			sandbox     TEXT,
			pre_balance TEXT,
			post_balance TEXT,
			PRIMARY KEY (chain_id, tx_hash, log_index)
		)`,
		`CREATE TABLE IF NOT EXISTS ingestion_cursor(
			chain_id   INTEGER NOT NULL,
			escrow     TEXT    NOT NULL,
			last_block INTEGER NOT NULL,
			block_hash TEXT,
			PRIMARY KEY (chain_id, escrow)
		)`,
		`CREATE TABLE IF NOT EXISTS block_hashes(
			chain_id   INTEGER NOT NULL,
			block_number INTEGER NOT NULL,
			block_hash TEXT NOT NULL,
			PRIMARY KEY (chain_id, block_number)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_attempts_task ON attempts(chain_id, escrow, task_id, attempt)`,
	}
	for _, q := range stmts {
		if _, err := s.db.Exec(q); err != nil {
			return fmt.Errorf("migrate: %w", err)
		}
	}
	return nil
}

// --- cursor ---------------------------------------------------------------

func (s *Store) Cursor(chainID int64, escrow string) (lastBlock int64, blockHash string, err error) {
	row := s.db.QueryRow(`SELECT last_block, block_hash FROM ingestion_cursor WHERE chain_id=? AND escrow=?`, chainID, escrow)
	if err := row.Scan(&lastBlock, &blockHash); err != nil {
		if err == sql.ErrNoRows {
			return -1, "", nil
		}
		return 0, "", err
	}
	return lastBlock, blockHash, nil
}

func (s *Store) SetCursor(tx *sql.Tx, chainID int64, escrow string, block int64, hash string) error {
	_, err := tx.Exec(`INSERT INTO ingestion_cursor(chain_id, escrow, last_block, block_hash)
		VALUES(?,?,?,?)
		ON CONFLICT(chain_id, escrow) DO UPDATE SET last_block=excluded.last_block, block_hash=excluded.block_hash`,
		chainID, escrow, block, hash)
	return err
}

func (s *Store) PutBlockHash(tx *sql.Tx, chainID int64, block int64, hash string) error {
	_, err := tx.Exec(`INSERT OR IGNORE INTO block_hashes(chain_id, block_number, block_hash) VALUES(?,?,?)`,
		chainID, block, hash)
	return err
}

// BlockHashesDesc returns processed block hashes newest-first, bounded by height.
func (s *Store) BlockHashesDesc(chainID int64, atOrBelow int64) ([]struct {
	Number int64
	Hash   string
}, error) {
	rows, err := s.db.Query(`SELECT block_number, block_hash FROM block_hashes
		WHERE chain_id=? AND block_number<=? ORDER BY block_number DESC LIMIT 512`, chainID, atOrBelow)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []struct {
		Number int64
		Hash   string
	}
	for rows.Next() {
		var e struct {
			Number int64
			Hash   string
		}
		if err := rows.Scan(&e.Number, &e.Hash); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// RollbackTo deletes derived rows above the given height (reorg recovery).
// Deletes and the cursor rewind commit together, so a crash can never leave rows
// removed while the cursor still points past them (which would skip re-ingestion).
func (s *Store) RollbackTo(chainID int64, escrow string, height int64) (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`DELETE FROM attempts WHERE chain_id=? AND block_number>?`, chainID, height)
	if err != nil {
		return 0, err
	}
	attempts, _ := res.RowsAffected()
	// Tasks whose creation or terminal event is above the ancestor get re-derived
	// on replay; attempt deletions above suffice for created tasks (TaskCreated
	// re-arrives idempotently), so we only drop terminal marks above the cut.
	if _, err = tx.Exec(`UPDATE tasks SET state='Open', terminal_tx=NULL, terminal_block=NULL,
		payout=NULL, fee=NULL, refunded=NULL
		WHERE chain_id=? AND escrow=? AND terminal_block>?`, chainID, escrow, height); err != nil {
		return attempts, err
	}
	if _, err = tx.Exec(`DELETE FROM tasks WHERE chain_id=? AND escrow=? AND created_block>?`, chainID, escrow, height); err != nil {
		return attempts, err
	}
	if _, err = tx.Exec(`DELETE FROM block_hashes WHERE chain_id=? AND block_number>?`, chainID, height); err != nil {
		return attempts, err
	}
	if _, err = tx.Exec(`UPDATE ingestion_cursor SET last_block=?, block_hash=(SELECT block_hash FROM block_hashes WHERE chain_id=? AND block_number=?)
		WHERE chain_id=? AND escrow=?`, height, chainID, height, chainID, escrow); err != nil {
		return attempts, err
	}
	return attempts, tx.Commit()
}

// --- tasks ----------------------------------------------------------------

type Task struct {
	ChainID       int64   `json:"chain_id"`
	Escrow        string  `json:"escrow"`
	TaskID        int64   `json:"task_id"`
	PolicyHash    string  `json:"policy_hash"`
	Buyer         string  `json:"buyer"`
	Seller        string  `json:"seller"`
	Verifier      string  `json:"verifier"`
	Target        string  `json:"target"`
	InvariantID   string  `json:"invariant_id"`
	MaxAmount     string  `json:"max_amount"`
	Deadline      int64   `json:"deadline"`
	Version       int64   `json:"version"`
	CreatedTx     string  `json:"created_tx"`
	CreatedBlock  int64   `json:"created_block"`
	State         string  `json:"state"`
	TerminalTx    *string `json:"terminal_tx"`
	TerminalBlock *int64  `json:"terminal_block"`
	Payout        *string `json:"payout"`
	Fee           *string `json:"fee"`
	Refunded      *string `json:"refunded"`
	Attempts      int64   `json:"attempts"`
}

const taskColumns = `t.chain_id, t.escrow, t.task_id, t.policy_hash, t.buyer, t.seller, t.verifier,
	t.target, t.invariant_id, t.max_amount, t.deadline, t.version, t.created_tx, t.created_block,
	t.state, t.terminal_tx, t.terminal_block, t.payout, t.fee, t.refunded,
	(SELECT COUNT(*) FROM attempts a WHERE a.chain_id=t.chain_id AND a.escrow=t.escrow AND a.task_id=t.task_id)`

// scanner is implemented by both *sql.Row and *sql.Rows.
type scanner interface{ Scan(dest ...any) error }

func scanTask(row scanner) (*Task, error) {
	var t Task
	err := row.Scan(&t.ChainID, &t.Escrow, &t.TaskID, &t.PolicyHash, &t.Buyer, &t.Seller,
		&t.Verifier, &t.Target, &t.InvariantID, &t.MaxAmount, &t.Deadline, &t.Version,
		&t.CreatedTx, &t.CreatedBlock, &t.State, &t.TerminalTx, &t.TerminalBlock,
		&t.Payout, &t.Fee, &t.Refunded, &t.Attempts)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (s *Store) ListTasks(chainID int64) ([]Task, error) {
	rows, err := s.db.Query(`SELECT `+taskColumns+`
		FROM tasks t WHERE t.chain_id=? ORDER BY t.task_id`, chainID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Task
	for rows.Next() {
		t, err := scanTask(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *t)
	}
	return out, rows.Err()
}

func (s *Store) GetTask(chainID int64, escrow string, taskID int64) (*Task, error) {
	row := s.db.QueryRow(`SELECT `+taskColumns+`
		FROM tasks t WHERE t.chain_id=? AND t.escrow=? AND t.task_id=?`, chainID, escrow, taskID)
	t, err := scanTask(row)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	return t, nil
}

// --- attempts -------------------------------------------------------------

type Attempt struct {
	ChainID      int64   `json:"chain_id"`
	TxHash       string  `json:"tx_hash"`
	LogIndex     int64   `json:"log_index"`
	Escrow       string  `json:"escrow"`
	TaskID       int64   `json:"task_id"`
	Attempt      int64   `json:"attempt"`
	EvidenceHash string  `json:"evidence_hash"`
	Passed       bool    `json:"passed"`
	BlockNumber  int64   `json:"block_number"`
	Sandbox      *string `json:"sandbox"`
	PreBalance   *string `json:"pre_balance"`
	PostBalance  *string `json:"post_balance"`
}

func (s *Store) ListAttempts(chainID int64, escrow string, taskID int64) ([]Attempt, error) {
	rows, err := s.db.Query(`SELECT chain_id, tx_hash, log_index, escrow, task_id, attempt,
		evidence_hash, passed, block_number, sandbox, pre_balance, post_balance
		FROM attempts WHERE chain_id=? AND escrow=? AND task_id=? ORDER BY attempt, log_index`,
		chainID, escrow, taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Attempt
	for rows.Next() {
		var a Attempt
		var passed int
		if err := rows.Scan(&a.ChainID, &a.TxHash, &a.LogIndex, &a.Escrow, &a.TaskID,
			&a.Attempt, &a.EvidenceHash, &passed, &a.BlockNumber, &a.Sandbox,
			&a.PreBalance, &a.PostBalance); err != nil {
			return nil, err
		}
		a.Passed = passed == 1
		out = append(out, a)
	}
	return out, rows.Err()
}

// --- stats ----------------------------------------------------------------

type Stats struct {
	TasksTotal        int64            `json:"tasks_total"`
	ByState           map[string]int64 `json:"by_state"`
	AttemptsTotal     int64            `json:"attempts_total"`
	CapturesPayoutSum string           `json:"captures_payout_sum"`
	FeesSum           string           `json:"fees_sum"`
	UniqueSellers     int64            `json:"unique_sellers"`
}

func (s *Store) Stats(chainID int64) (*Stats, error) {
	st := &Stats{ByState: map[string]int64{}}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM tasks WHERE chain_id=?`, chainID).Scan(&st.TasksTotal); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT state, COUNT(*) FROM tasks WHERE chain_id=? GROUP BY state`, chainID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var k string
		var v int64
		_ = rows.Scan(&k, &v)
		st.ByState[k] = v
	}
	rows.Close()
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM attempts WHERE chain_id=?`, chainID).Scan(&st.AttemptsTotal)
	_ = s.db.QueryRow(`SELECT COALESCE(SUM(CAST(payout AS INTEGER)),0) FROM tasks WHERE chain_id=? AND state='Captured'`, chainID).Scan(&st.CapturesPayoutSum)
	_ = s.db.QueryRow(`SELECT COALESCE(SUM(CAST(fee AS INTEGER)),0) FROM tasks WHERE chain_id=? AND state='Captured'`, chainID).Scan(&st.FeesSum)
	_ = s.db.QueryRow(`SELECT COUNT(DISTINCT seller) FROM tasks WHERE chain_id=?`, chainID).Scan(&st.UniqueSellers)
	return st, nil
}
