//! Proof402 market simulator — SIMULATED data, never live.
//!
//! Question: what changes when payment waits for proof?
//!
//! A buyer sends 1,000 tasks (1.00 USDC each) to a market of four sellers whose
//! quality it does not know and which changes over time. The buyer learns only from
//! verified outcomes (what Proof402 receipts record) and routes with a discounted
//! upper-confidence rule, so it must notice a seller getting worse and try a newcomer.
//!
//! Two baselines settle with plain pay-on-response x402:
//!   - same routing: identical choices, so the only difference is the escrow
//!     (failed work is refunded instead of paid);
//!   - uniform routing: a buyer with no verified record picks sellers at random.
//!
//! Deterministic: a seeded LCG drives every draw. Output: out/latest.json
//! (schema proof402.sim/2), served to the site's Simulation page only.

use serde::Serialize;
use std::fs;
use std::path::Path;

const TASKS: usize = 1000;
const PRICE: f64 = 1.00; // USDC per task, the live loop's amount
const GAMMA: f64 = 0.98; // per-task decay of the verified record (memory ≈ 50 tasks)
const C: f64 = 0.35; // exploration weight
const WINDOW: usize = 50;

struct Rng(u64);
impl Rng {
    fn new(seed: u64) -> Self {
        Rng(seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407))
    }
    fn f64(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[derive(Serialize, Clone)]
struct Segment {
    from: usize,
    to: usize,
    pass_rate: f64,
}

#[derive(Serialize)]
struct Seller {
    id: &'static str,
    role: &'static str,
    segments: Vec<Segment>,
}

impl Seller {
    fn rate(&self, t: usize) -> Option<f64> {
        self.segments.iter().find(|s| t >= s.from && t <= s.to).map(|s| s.pass_rate)
    }
}

#[derive(Serialize)]
struct Run {
    task: usize,
    seller: &'static str,
    passed: bool,
    reason: &'static str,
}

#[derive(Serialize)]
struct Window {
    end: usize,
    share: [usize; 4],
    passed: usize,
    uniform_passed: usize,
}

#[derive(Serialize)]
struct Point {
    task: usize,
    same_routing: f64,
    uniform_routing: f64,
}

#[derive(Serialize)]
struct Totals {
    tasks: usize,
    passed: usize,
    paid_usdc: f64,
    refunded_usdc: f64,
    paid_for_failed_usdc: f64,
}

#[derive(Serialize)]
struct Out {
    schema: &'static str,
    label: &'static str,
    seed: u64,
    tasks: usize,
    price_usdc: f64,
    policy: Policy,
    sellers: Vec<Seller>,
    events: Vec<Event>,
    proof402: Totals,
    x402_same_routing: Totals,
    x402_uniform_routing: Totals,
    adaptation: Adaptation,
    windows: Vec<Window>,
    wasted: Vec<Point>,
    runs: Vec<Run>,
}

#[derive(Serialize)]
struct Policy {
    name: &'static str,
    gamma: f64,
    c: f64,
    learns_from: &'static str,
}

#[derive(Serialize)]
struct Event {
    task: usize,
    text: &'static str,
}

#[derive(Serialize)]
struct Adaptation {
    /// Tasks after C's decline until C got at most 2 of the trailing 20 tasks.
    moved_off_c_after: Option<usize>,
    /// Tasks after D's arrival until D got at least 10 of the trailing 20 tasks.
    adopted_d_after: Option<usize>,
}

fn totals(tasks: usize, passed: usize, paid_on_failure: bool) -> Totals {
    let failed = (tasks - passed) as f64 * PRICE;
    Totals {
        tasks,
        passed,
        paid_usdc: if paid_on_failure { tasks as f64 * PRICE } else { passed as f64 * PRICE },
        refunded_usdc: if paid_on_failure { 0.0 } else { failed },
        paid_for_failed_usdc: if paid_on_failure { failed } else { 0.0 },
    }
}

fn main() {
    let seed: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(42);
    let seg = |from, to, pass_rate| Segment { from, to, pass_rate };
    let sellers = vec![
        Seller { id: "A", role: "honest but outmatched (like live specialist A)", segments: vec![seg(1, TASKS, 0.05)] },
        Seller { id: "B", role: "strong and steady (like live specialist B)", segments: vec![seg(1, TASKS, 0.92)] },
        Seller { id: "C", role: "good, then gets much worse at task 400", segments: vec![seg(1, 400, 0.95), seg(401, TASKS, 0.15)] },
        Seller { id: "D", role: "newcomer, joins at task 600, the best", segments: vec![seg(600, TASKS, 0.98)] },
    ];
    let events = vec![
        Event { task: 400, text: "C gets much worse" },
        Event { task: 600, text: "D joins" },
    ];

    let mut rng = Rng::new(seed);
    let mut urng = Rng::new(seed ^ 0x9e37_79b9_7f4a_7c15);
    let mut n = [0f64; 4]; // discounted tasks per seller
    let mut s = [0f64; 4]; // discounted verified passes
    let mut tried = [false; 4];
    let (mut passed, mut upassed) = (0usize, 0usize);
    let (mut wasted_same, mut wasted_uniform) = (0f64, 0f64);
    let mut runs = Vec::with_capacity(TASKS);
    let mut windows = Vec::new();
    let mut wasted = vec![Point { task: 0, same_routing: 0.0, uniform_routing: 0.0 }];
    let mut win = Window { end: 0, share: [0; 4], passed: 0, uniform_passed: 0 };
    let mut recent: Vec<usize> = Vec::new();
    let (mut off_c, mut on_d) = (None, None);

    for t in 1..=TASKS {
        for i in 0..4 {
            n[i] *= GAMMA;
            s[i] *= GAMMA;
        }
        let avail: Vec<usize> = (0..4).filter(|&i| sellers[i].rate(t).is_some()).collect();

        // Proof402 buyer: discounted UCB over verified outcomes; an untried seller goes first.
        let (pick, reason) = if let Some(&i) = avail.iter().find(|&&i| !tried[i]) {
            (i, "new seller: tried once")
        } else {
            let total: f64 = avail.iter().map(|&i| n[i]).sum::<f64>().max(1.0);
            let mean = |i: usize| s[i] / n[i].max(1e-9);
            let score = |i: usize| mean(i) + C * (total.ln().max(0.0) / n[i].max(1e-9)).sqrt();
            let best = *avail.iter().max_by(|&&a, &&b| score(a).total_cmp(&score(b))).unwrap();
            let top = *avail.iter().max_by(|&&a, &&b| mean(a).total_cmp(&mean(b))).unwrap();
            (best, if best == top { "best verified record" } else { "re-checking a seller" })
        };
        tried[pick] = true;
        let ok = rng.f64() < sellers[pick].rate(t).unwrap();
        n[pick] += 1.0;
        if ok {
            s[pick] += 1.0;
            passed += 1;
            win.passed += 1;
        } else {
            wasted_same += PRICE;
        }
        runs.push(Run { task: t, seller: sellers[pick].id, passed: ok, reason });
        win.share[pick] += 1;

        // Baseline buyer without verified records: uniform over available sellers.
        let u = avail[(urng.f64() * avail.len() as f64) as usize];
        if urng.f64() < sellers[u].rate(t).unwrap() {
            upassed += 1;
            win.uniform_passed += 1;
        } else {
            wasted_uniform += PRICE;
        }

        recent.push(pick);
        if recent.len() > 20 {
            recent.remove(0);
        }
        if t > 400 && off_c.is_none() && recent.iter().filter(|&&i| i == 2).count() <= 2 {
            off_c = Some(t - 400);
        }
        if t >= 600 && on_d.is_none() && recent.iter().filter(|&&i| i == 3).count() >= 10 {
            on_d = Some(t - 600);
        }
        if t % 10 == 0 {
            wasted.push(Point { task: t, same_routing: wasted_same, uniform_routing: wasted_uniform });
        }
        if t % WINDOW == 0 {
            win.end = t;
            windows.push(std::mem::replace(&mut win, Window { end: 0, share: [0; 4], passed: 0, uniform_passed: 0 }));
        }
    }

    let out = Out {
        schema: "proof402.sim/2",
        label: "SIMULATED",
        seed,
        tasks: TASKS,
        price_usdc: PRICE,
        policy: Policy {
            name: "discounted upper-confidence routing",
            gamma: GAMMA,
            c: C,
            learns_from: "verified outcomes only (pass/fail as recorded in receipts)",
        },
        sellers,
        events,
        proof402: totals(TASKS, passed, false),
        x402_same_routing: totals(TASKS, passed, true),
        x402_uniform_routing: totals(TASKS, upassed, true),
        adaptation: Adaptation { moved_off_c_after: off_c, adopted_d_after: on_d },
        windows,
        wasted,
        runs,
    };

    fs::create_dir_all("out").expect("create out/");
    fs::write(Path::new("out").join("latest.json"), serde_json::to_string_pretty(&out).expect("serialize")).expect("write out/latest.json");
    println!(
        "SIMULATED: {} tasks, seed {}: verified-routing passed {} ({:.1}%), uniform {} ({:.1}%); \
         paid for failed work: proof402 0.00, x402 same routing {:.2}, x402 uniform {:.2} USDC; \
         off C after {:?}, onto D after {:?} tasks",
        TASKS, seed, passed, passed as f64 / 10.0, upassed, upassed as f64 / 10.0,
        wasted_same, wasted_uniform, off_c, on_d
    );
}
