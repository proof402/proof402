/** Mirrors the Go indexer's derived view (types are the API contract). */

export interface Task {
  chain_id: number;
  escrow: string;
  task_id: number;
  policy_hash: string;
  buyer: string;
  seller: string;
  verifier: string;
  target: string;
  invariant_id: string;
  max_amount: string;
  deadline: number;
  version: number;
  created_tx: string;
  created_block: number;
  state: "Open" | "Captured" | "Reclaimed" | "Voided";
  terminal_tx: string | null;
  terminal_block: number | null;
  payout: string | null;
  fee: string | null;
  refunded: string | null;
  attempts: number;
}

export interface Attempt {
  chain_id: number;
  tx_hash: string;
  log_index: number;
  escrow: string;
  task_id: number;
  attempt: number;
  evidence_hash: string;
  passed: boolean;
  block_number: number;
  sandbox: string | null;
  pre_balance: string | null;
  post_balance: string | null;
}

export interface ReceiptV1 {
  schema: string;
  commitment: {
    chain_id: number;
    escrow: string;
    task_id: number;
    policy_hash: string;
    terms: {
      version: number;
      buyer: string;
      seller: string;
      verifier: string;
      target: string;
      invariant_id: string;
      asset: string;
      max_amount: string;
      max_amount_human: string;
      decimals: number;
      deadline: number;
      deadline_human: string;
    };
  };
  evidence: {
    verifier_version: string;
    attempts: Array<{
      attempt: number;
      evidence_hash: string;
      passed: boolean;
      tx_hash: string;
      log_index: number;
      block_number: number;
      sandbox?: string;
      pre_balance?: string;
      post_balance?: string;
    }>;
  };
  outcome: {
    state: "OPEN_AFTER_INVALID" | "CAPTURED" | "RECLAIMED" | "VOIDED";
    settlement_tx: string | null;
    settlement_block: number | null;
    payout?: string;
    payout_human?: string;
    fee?: string;
    fee_human?: string;
    refunded?: string;
    refunded_human?: string;
  };
  metadata: { explorer: string; generated_at: string; commitment_sha256: string };
}

export interface Health {
  ok: boolean;
  chain_id: number;
  escrow: string;
  latest_block: number;
  cursor_block: number;
  blocks_behind: number;
  stale: boolean;
  /** This deployment's verifier. The escrow accepts any verifier a buyer names. */
  verifier?: string;
  verifier_version: string;
}

export interface Stats {
  tasks_total: number;
  by_state: Record<string, number>;
  attempts_total: number;
  captures_payout_sum: string;
  fees_sum: string;
  unique_sellers: number;
}

/** The Rust simulator's isolated output envelope (SIMULATED — never live data). */
export interface SimTotals {
  tasks: number;
  passed: number;
  paid_usdc: number;
  refunded_usdc: number;
  paid_for_failed_usdc: number;
}

/** Simulator output (schema proof402.sim/2). SIMULATED — never mixed with live data. */
export interface SimRun {
  schema: "proof402.sim/2";
  label: "SIMULATED";
  seed: number;
  tasks: number;
  price_usdc: number;
  policy: { name: string; gamma: number; c: number; learns_from: string };
  sellers: { id: string; role: string; segments: { from: number; to: number; pass_rate: number }[] }[];
  events: { task: number; text: string }[];
  proof402: SimTotals;
  x402_same_routing: SimTotals;
  x402_uniform_routing: SimTotals;
  adaptation: { moved_off_c_after: number | null; adopted_d_after: number | null };
  windows: { end: number; share: [number, number, number, number]; passed: number; uniform_passed: number }[];
  wasted: { task: number; same_routing: number; uniform_routing: number }[];
  runs: { task: number; seller: string; passed: boolean; reason: string }[];
}
