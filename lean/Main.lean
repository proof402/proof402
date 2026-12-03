import Proof402.StateMachine

open Proof402

def main : IO Unit := do
  IO.println "Proof402 state machine — machine-checked in Lean 4"
  IO.println ""
  for line in summary do
    IO.println s!"  ✓ {line}"
  IO.println ""
  IO.println "The same five facts the Solidity suite verifies by example,"
  IO.println "proven here for all possible traces."
