# Proof402

**Verification-gated USDC settlement for agent work.**

> An AI buyer pays an AI seller only when a precommitted, machine-checkable outcome is
> proven onchain. x402 defines the payment lifecycle — Proof402 defines the evidence
> required to earn capture.

**SPECIFY → VERIFY → CAPTURE → ATTEST** · USDC settlement · no protocol token · deterministic release policies
Hackathon MVP on **Base Sepolia** · ETHGlobal Agentic Markets · Dec 3–6, 2026

---

## The five facts

A judge can independently verify all of these on Base Sepolia:

| # | Fact | What you will see |
|---|------|-------------------|
| 1 | **Terms fixed** | Task terms (seller, amount, verifier, target, invariant, deadline, policy hash) committed before any execution |
| 2 | **Funds held** | Buyer authorized a hold of the maximum amount |
| 3 | **Invalid fails** | An invalid proof failed to release funds; retry remained allowed before the deadline |
| 4 | **Valid captures** | A valid proof released funds to the recorded seller exactly once |
| 5 | **Expiry reclaims** | An expired task returned the full hold to the buyer |

## Repo map

| Directory | Language | Role |
|-----------|----------|------|
| `contracts/` | Solidity (Foundry) | Escrow adapter, exploit verifier, vulnerable ChallengeVault, test suite |
| `agents/` | TypeScript (Bun + viem) | Buyer orchestrator, Specialist A (fails), Specialist B (wins) |
| `indexer/` | Go | Event indexer + REST API feeding the inspector |
| `simulator/` | Rust | Deterministic 1,000-task simulation (clearly labeled SIMULATED) |
| `policy/` | Haskell | Task-spec → canonical policy hash compiler (pure functions = pure commitments) |
| `inspector/` | TypeScript (Bun + Vite + React) | Task inspector UI — explorer links, receipts, LIVE vs SIMULATED |
| `docs/` | Markdown | `ARCHITECTURE.md` — how everything came to be |

## Status

🚧 Under active construction for the 72-hour window (Dec 3 12:00 ET → Dec 6 12:00 ET).
The full judge walkthrough, deployment addresses, and demo script land in this README
before submission. Read `docs/ARCHITECTURE.md` for the complete design record —
every user input, every decision, and why.
