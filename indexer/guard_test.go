package main

import (
	"math/big"
	"testing"
	"time"
)

func TestHeistGuardLimits(t *testing.T) {
	g := NewHeistGuard(20*time.Second, 3, 5, big.NewInt(1))
	t0 := time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)

	if r := g.admit("a", t0); r != nil {
		t.Fatalf("first attempt refused: %+v", r)
	}
	if r := g.admit("a", t0.Add(5*time.Second)); r == nil || r.Verdict != "rate_limited" || !r.Fallback {
		t.Fatalf("cooldown not enforced: %+v", r)
	}
	if r := g.admit("a", t0.Add(25*time.Second)); r != nil {
		t.Fatalf("after cooldown refused: %+v", r)
	}
	if r := g.admit("a", t0.Add(50*time.Second)); r != nil {
		t.Fatalf("third attempt refused: %+v", r)
	}
	if r := g.admit("a", t0.Add(80*time.Second)); r == nil || r.Verdict != "rate_limited" {
		t.Fatalf("per-hour cap not enforced: %+v", r)
	}
	// other clients share the daily cap (5): a used 3, b gets 2, c is refused
	if g.admit("b", t0) != nil || g.admit("b", t0.Add(30*time.Second)) != nil {
		t.Fatal("second client refused under daily cap")
	}
	if r := g.admit("c", t0); r == nil || r.Verdict != "daily_cap" {
		t.Fatalf("daily cap not enforced: %+v", r)
	}
	if left := g.dailyLeft(t0); left != 0 {
		t.Fatalf("dailyLeft = %d, want 0", left)
	}
	// next UTC day resets the cap; an hour later resets a's window
	if r := g.admit("c", t0.Add(24*time.Hour)); r != nil {
		t.Fatalf("day rollover not applied: %+v", r)
	}
}
