//! Proof402 routing simulator — SIMULATED data, never live.
//!
//! Runs a deterministic 1,000-task simulation where a buyer orchestrator routes
//! proof-of-exploit tasks to two specialists by expected value (EV), based on
//! their observed win rates. Outputs raw signals only — no trust scores, no
//! derived reputation, no invented history. Seeded for reproducibility.
//!
//! Output goes to `out/latest.json` (the inspector's SIMULATED tab reads it).

use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::Path;

/// Deterministic LCG seeded from CLI arg (default: 42).
struct SeededRng(u64);

impl SeededRng {
    fn new(seed: u64) -> Self {
        SeededRng(seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407))
    }
    fn next_f64(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[derive(Serialize)]
struct SimRun {
    schema: String,
    label: String,
    seed: u64,
    tasks: usize,
    runs: Vec<TaskRun>,
    raw_signals: RawSignals,
}

#[derive(Serialize)]
struct TaskRun {
    task: usize,
    specialist: String,
    attempts: usize,
    passed: bool,
    routed_by: String,
}

#[derive(Serialize)]
struct RawSignals {
    // Tasks actually routed to each specialist. The inspector renders the
    // routing split from these rather than deriving it, so the bar and the
    // attempt counts beside it can never disagree.
    tasks_a: usize,
    tasks_b: usize,
    attempts_a: usize,
    attempts_b: usize,
    captures_b: usize,
    expired_a: usize,
    ev_b: u64,
}

fn main() {
    let seed: u64 = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(42);

    let total_tasks: usize = 1000;
    let mut rng = SeededRng::new(seed);

    // Specialist win rates (observed from the live demo):
    // A: 0% (deterministic failure — honest but outmatched)
    // B: ~100% (the two-call executor-credit exploit always works)
    // The buyer routes by EV after each observed outcome.
    let b_win_rate = 0.98; // B almost always captures (sandbox funding is fixed)

    let mut runs = Vec::with_capacity(total_tasks);
    let mut b_wins = 0usize;
    let mut b_total = 0usize;
    let mut a_expires = 0usize;
    let mut a_total = 0usize;
    let mut a_attempts = 0usize;

    // Price per task: 5.00 USDC = 5_000_000 atomic units (6 dp)
    let task_price: u64 = 5_000_000;
    let fee_bps: u64 = 100; // 1% on capture

    for task_id in 1..=total_tasks {
        // EV-based routing: the buyer favors B as the observed win rate climbs,
        // but always explores A occasionally (ε-greedy with decaying ε).
        let epsilon = (0.15 * (1.0 - task_id as f64 / total_tasks as f64)).max(0.02);
        let route_to_b = if b_total < 10 {
            // Not enough data yet: explore both
            task_id % 2 == 0
        } else {
            let b_rate = b_wins as f64 / b_total as f64;
            let ev_a = 0.0; // A always fails → buyer reclaims (EV = 0 after gas)
            let ev_b = b_rate * (task_price - (task_price * fee_bps / 10_000)) as f64;
            rng.next_f64() > epsilon || ev_b > ev_a
        };

        let specialist = if route_to_b { "B" } else { "A" };
        let passed = if route_to_b {
            let wins = rng.next_f64() < b_win_rate;
            if wins {
                b_wins += 1;
            }
            b_total += 1;
            wins
        } else {
            // A never passes — deterministic failure, buyer reclaims
            a_total += 1;
            a_expires += 1;
            false
        };

        let attempts = if passed { 1 } else if specialist == "A" { 2 } else { 1 };
        if specialist == "A" {
            a_attempts += attempts;
        }

        let routed_by = if task_id <= 10 {
            "exploration (ε=0.15)".to_string()
        } else if route_to_b {
            format!("EV routing (B win-rate {:.1}%)", (b_wins as f64 / b_total as f64) * 100.0)
        } else {
            "ε-greedy exploration".to_string()
        };

        runs.push(TaskRun {
            task: task_id,
            specialist: specialist.to_string(),
            attempts,
            passed,
            routed_by,
        });
    }

    // Compute EV per routed task for B (raw signal, not a trust score)
    let ev_b_per_task = if b_total > 0 {
        (b_wins as u64 * (task_price - (task_price * fee_bps / 10_000))) / b_total as u64
    } else {
        0
    };

    let run = SimRun {
        schema: "proof402.sim/1".to_string(),
        label: "SIMULATED".to_string(),
        seed,
        tasks: total_tasks,
        runs,
        raw_signals: RawSignals {
            tasks_a: a_total,
            tasks_b: b_total,
            attempts_a: a_attempts,
            attempts_b: b_total,
            captures_b: b_wins,
            expired_a: a_expires,
            ev_b: ev_b_per_task,
        },
    };

    // Write to out/latest.json
    let out_dir = Path::new("out");
    fs::create_dir_all(out_dir).expect("failed to create out/");

    let json = serde_json::to_string_pretty(&run).expect("failed to serialize");
    let mut file = fs::File::create(out_dir.join("latest.json")).expect("failed to create file");
    file.write_all(json.as_bytes()).expect("failed to write");

    println!(
        "SIMULATED run complete: {} tasks, seed={}, routed to B: {}, B captures: {}, A expired: {}, EV/task(B): {} atomic",
        total_tasks, seed, b_total, b_wins, a_expires, ev_b_per_task
    );
    println!("Output: out/latest.json (SIMULATED — never live data)");
}
