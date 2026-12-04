package main

import (
	"path/filepath"
	"strings"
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

// After an escrow is replaced, the earlier escrow's tasks stay readable: a task id is
// looked up in the current escrow first, then in each previous one, with its own proofs.
func TestTasksOfPreviousEscrowStayReadable(t *testing.T) {
	const next = "0x00000000000000000000000000000000000E5C02"
	_, h := testAPI(t, func(a *APIServer) {
		a.EscrowHex = next
		a.PreviousEscrows = []string{testEscrow}
	})
	rr := getReq(t, h, "/v1/tasks/84532/2")
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"escrow":"`+testEscrow+`"`) {
		t.Fatalf("task 2 of the previous escrow: %d %s", rr.Code, rr.Body.String())
	}
	if rr := getReq(t, h, "/v1/tasks/84532/2/attempts"); !strings.Contains(rr.Body.String(), `"count":2`) {
		t.Fatalf("its proofs: %s", rr.Body.String())
	}
	if rr := getReq(t, h, "/v1/tasks/84532/99"); rr.Code != 404 {
		t.Fatalf("unknown task: %d", rr.Code)
	}
	if rr := getReq(t, h, "/health"); !strings.Contains(rr.Body.String(), `"previous_escrows":["`+testEscrow+`"]`) {
		t.Fatalf("health lists the previous escrow: %s", rr.Body.String())
	}
	// Without the previous escrow configured, its tasks are not served as the current one's.
	_, h2 := testAPI(t, func(a *APIServer) { a.EscrowHex = next })
	if rr := getReq(t, h2, "/v1/tasks/84532/2"); rr.Code != 404 {
		t.Fatalf("task of an unlisted escrow: %d", rr.Code)
	}
}
