package main

import (
	"path/filepath"
	"testing"
)

// A rollback must rewind the cursor with the rows it deletes, or ingestion would
// resume past the gap and never re-read it (the Dec 4 incident).
func TestRollbackRewindsCursorAtomically(t *testing.T) {
	s, err := OpenStore(filepath.Join(t.TempDir(), "i.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	const chain, esc = int64(84532), "0xE5C"
	tx, _ := s.db.Begin()
	for _, b := range []int64{100, 150, 200} {
		if err := s.PutBlockHash(tx, chain, b, "0xh"); err != nil {
			t.Fatal(err)
		}
	}
	for id, b := range map[int64]int64{1: 100, 2: 200} {
		if _, err := tx.Exec(`INSERT INTO tasks(chain_id, escrow, task_id, policy_hash, buyer, seller, verifier, target,
			invariant_id, max_amount, deadline, version, created_tx, created_block, state)
			VALUES(?,?,?,'p','b','s','v','t','i','1',0,1,'0x',?,'Open')`, chain, esc, id, b); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.SetCursor(tx, chain, esc, 200, "0xh"); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	if _, err := s.RollbackTo(chain, esc, 150); err != nil {
		t.Fatal(err)
	}
	cur, _, err := s.Cursor(chain, esc)
	if err != nil || cur != 150 {
		t.Fatalf("cursor = %d, %v; want 150", cur, err)
	}
	tasks, _ := s.ListTasks(chain)
	if len(tasks) != 1 || tasks[0].TaskID != 1 {
		t.Fatalf("tasks after rollback = %+v; want only task 1", tasks)
	}
}
