/-
  Proof402 State Machine — machine-checked in Lean 4.

  This module models the escrow's task lifecycle and proves the five-fact
  security invariants for ALL possible traces, not just the ones we tested.

  Compile:  lake build
  Run:      lake exe proof402-lean
-/

namespace Proof402

/-- Task lifecycle states (mirrors the Solidity `TaskState` enum). -/
inductive TaskState where
  | open
  | captured
  | reclaimed
  | voided
  deriving Repr, BEq, DecidableEq

/-- Is this a terminal state? -/
def isTerminal : TaskState → Bool
  | .open => false
  | .captured => true
  | .reclaimed => true
  | .voided => true

/-- Events that drive transitions. -/
inductive Event where
  | submitEvidence : Bool → Event   -- true = verified, false = rejected
  | reclaim : Event
  | void : Event
  deriving Repr

/-- A task with its committed terms. -/
structure Task where
  seller : Nat
  amount : Nat
  deadline : Nat   -- unix seconds
  state : TaskState
  deriving Repr

/-- Replace only the state field; every committed term is carried through. -/
def Task.withState (t : Task) (s : TaskState) : Task :=
  { t with state := s }

/-- Current time (block timestamp). -/
abbrev Time := Nat

/--
The transition function. Returns `none` when the transition is invalid — in
Solidity these are the paths that revert. This is the whole machine: the
settlement contract adds token movement, not state.
-/
def nextState (t : Task) (e : Event) (now : Time) : Option TaskState :=
  if t.state = .open then
    match e with
    | .submitEvidence verified =>
      if now > t.deadline then none
      else some (if verified then .captured else .open)
    | .reclaim =>
      if now ≤ t.deadline then none else some .reclaimed
    | .void => some .voided
  else
    none

/-- Apply an event to a task, leaving the task untouched when the event is invalid. -/
def step (t : Task) (e : Event) (now : Time) : Option Task :=
  (nextState t e now).map t.withState

/-! ## Fact 1 — terminal states are absorbing -/

/-- A task in a terminal state never transitions out, for any event and time. -/
theorem terminal_no_exit (t : Task) (e : Event) (now : Time)
    (h : isTerminal t.state = true) : nextState t e now = none := by
  cases hs : t.state <;> simp [nextState, isTerminal, hs] at h ⊢

/-! ## Fact 2 — reclaim requires expiry -/

/-- Reclaim before or at the deadline always fails, even on an Open task. -/
theorem reclaim_needs_expiry (t : Task) (now : Time)
    (hEarly : now ≤ t.deadline) : nextState t .reclaim now = none := by
  cases hs : t.state <;> simp [nextState, hs, hEarly]

/-! ## Fact 3 — invalid evidence preserves Open -/

/-- Rejected evidence on an Open, unexpired task leaves it Open (no funds move). -/
theorem invalid_preserves_open (t : Task) (now : Time)
    (hOpen : t.state = .open) (hInTime : now ≤ t.deadline) :
    nextState t (.submitEvidence false) now = some .open := by
  simp [nextState, hOpen, hInTime]

/-! ## Fact 4 — the seller is immutable -/

/-- `withState` cannot change any committed term, including the seller. -/
theorem withState_seller (t : Task) (s : TaskState) : (t.withState s).seller = t.seller := rfl

/-- No transition changes the seller: the payout recipient is always the
recorded seller, never the caller. -/
theorem seller_never_changes (t : Task) (e : Event) (now : Time) (r : Task)
    (h : step t e now = some r) : r.seller = t.seller := by
  unfold step at h
  cases hc : nextState t e now with
  | none => simp [hc] at h
  | some s =>
    simp [hc] at h
    subst h
    exact withState_seller t s

/-! ## Fact 5 — capture requires verified evidence -/

/-- A task can only become Captured through evidence marked verified. -/
theorem capture_requires_verified (t : Task) (now : Time) (verified : Bool)
    (h : nextState t (.submitEvidence verified) now = some .captured) :
    verified = true := by
  cases hs : t.state <;> simp [nextState, hs] at h
  exact h.2

/-! ## Trace form — the seller survives any sequence of events -/

/-- A trace is a list of events stamped with the time they arrived. -/
abbrev Trace := List (Event × Time)

/-- Run a trace; invalid steps leave the task where it was. -/
def applyTrace (t : Task) : Trace → Task
  | [] => t
  | (e, now) :: rest =>
    match step t e now with
    | some t' => applyTrace t' rest
    | none => t

/-- After any trace whatsoever, the payout recipient is still the seller the
buyer committed to when the task was created. -/
theorem applyTrace_preserves_seller (t : Task) (tr : Trace) :
    (applyTrace t tr).seller = t.seller := by
  induction tr generalizing t with
  | nil => rfl
  | cons hd tl ih =>
    obtain ⟨e, now⟩ := hd
    simp only [applyTrace]
    cases hstep : step t e now with
    | none => rfl
    | some t' =>
      rw [ih t']
      exact seller_never_changes t e now t' hstep

/-- Human-readable summary of what was proved. -/
def summary : List String :=
  [ "terminal_no_exit          — terminal states never transition out"
  , "reclaim_needs_expiry      — reclaim before the deadline always fails"
  , "invalid_preserves_open    — rejected evidence leaves the task Open"
  , "withState_seller          — committed terms survive state updates"
  , "seller_never_changes      — the recorded seller is always the payee"
  , "capture_requires_verified — only verified evidence can capture"
  , "applyTrace_preserves_seller — true after any sequence of events"
  ]

end Proof402
