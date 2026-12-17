//! The planner: which models to try, in which order, and how.
//!
//! Every installed model that fits in memory is a candidate. For each one the planner has
//! two measured numbers: how often it gets this kind of task right (the competence table,
//! filled by calibration) and how long it will take on this device (measured speeds). A plan
//! is an ordered chain of rungs. A rung's answer is checked; if a check fails, the task moves
//! to the next rung.
//!
//! The chain is chosen by expected utility. With `p` the chance a rung is right, `d` the chance
//! a wrong answer is caught by the checks for this kind of task, and `f` the chance a right
//! answer is wrongly rejected:
//!
//! ```text
//! accept = p(1 - f) + (1 - p)(1 - d)
//! P(chain) = p(1 - f) + (1 - accept) * P(rest)        expected success
//! T(chain) = t + (1 - accept) * T(rest)               expected seconds
//! utility  = P - price * T
//! ```
//!
//! `price` is what a second of waiting costs in expected success: high in Speed mode, low in
//! Max, raised on battery and raised for conversational requests, where waiting is felt most,
//! and halved for code, where a wrong program costs more than the wait. Where no check exists (`d = 0`) the best chain is a single
//! rung and the formula reduces to choosing the model with the best accuracy/time trade-off.

use super::classify::{Classification, Difficulty, TaskKind};
use crate::store::CalibrationRow;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Speed,
    #[default]
    Balanced,
    Max,
}

impl Mode {
    pub fn parse(s: &str) -> Option<Mode> {
        match s {
            "speed" => Some(Mode::Speed),
            "balanced" => Some(Mode::Balanced),
            "max" => Some(Mode::Max),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Mode::Speed => "speed",
            Mode::Balanced => "balanced",
            Mode::Max => "max",
        }
    }

    /// Expected success given up per second of waiting.
    pub fn time_price(self) -> f64 {
        match self {
            Mode::Speed => 1.0 / 45.0,
            Mode::Balanced => 1.0 / 300.0,
            Mode::Max => 1.0 / 20_000.0,
        }
    }

    fn max_rungs(self) -> usize {
        match self {
            Mode::Speed => 1,
            Mode::Balanced => 3,
            Mode::Max => 2,
        }
    }
}

/// How a rung works on the task.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Strategy {
    /// One generation.
    Direct,
    /// The model may call an exact calculator, and its arithmetic is re-computed.
    Calc,
    /// Code is extracted and run in the sandbox; failures are fed back for repair.
    CodeCheck,
    /// Output constrained to JSON by the engine's grammar sampler.
    Structured,
    /// Answer from supplied passages with citations that are checked.
    Grounded,
    /// One model works through a task in a workspace with tools (never chosen by the planner;
    /// agent turns put it on their route card).
    Agent,
}

impl Strategy {
    pub fn as_str(self) -> &'static str {
        match self {
            Strategy::Direct => "direct",
            Strategy::Calc => "calc",
            Strategy::CodeCheck => "code_check",
            Strategy::Structured => "structured",
            Strategy::Grounded => "grounded",
            Strategy::Agent => "agent",
        }
    }
}

/// One installed model as the planner sees it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Candidate {
    pub model_id: String,
    pub name: String,
    /// Capability ordering: billions of parameters.
    pub rank: f64,
    /// Can it be loaded now (possibly after unloading idle models)?
    pub fits: bool,
    pub fit_note: Option<String>,
    pub loaded: bool,
    pub gen_tps: f64,
    pub prompt_tps: f64,
    pub load_s: f64,
    pub tools: bool,
    pub thinking: bool,
    pub ctx: u32,
    /// Tokens of reasoning the model writes even when none is asked for (models that always
    /// reason, at their lowest effort level); 0 for models with an off switch.
    #[serde(default)]
    pub reasoning_floor: u32,
}

#[derive(Debug, Clone, Copy, Default)]
struct Stat {
    n: f64,
    passed: f64,
}

/// Measured competence: pass rates per model and task kind.
#[derive(Debug, Clone, Default)]
pub struct Competence {
    /// (model, kind) -> truth-graded calibration results, summed over strategies.
    graded: HashMap<(String, TaskKind), Stat>,
    /// (model, kind) -> how often answers passed their checks in real use.
    usage: HashMap<(String, TaskKind), Stat>,
    /// kind -> wrong answers seen in calibration, and how many of them the checks caught.
    caught: HashMap<TaskKind, Stat>,
    /// kind -> right answers seen in calibration, and how many of them the checks rejected.
    alarms: HashMap<TaskKind, Stat>,
    /// The same two counts for coding requests that carried their own tests, where the check
    /// is running those tests. Pooled over kinds: it is one check.
    caught_tests: Stat,
    alarms_tests: Stat,
}

/// Weight of the size-based prior, in pseudo-observations.
const PRIOR_WEIGHT: f64 = 3.0;
/// Weight of the built-in guess at how good the checks are, in pseudo-observations.
const VERIFIER_PRIOR_WEIGHT: f64 = 4.0;

/// Strategy keys of the rows that describe the checks rather than a model's answers.
pub const CHECK_WRONG: &str = "check:wrong";
pub const CHECK_RIGHT: &str = "check:right";
/// The same, for coding requests that stated tests of their own.
pub const CHECK_TESTS_WRONG: &str = "check_tests:wrong";
pub const CHECK_TESTS_RIGHT: &str = "check_tests:right";

/// Before anything is measured: tests the user supplied catch most wrong code (not all, since
/// they cover only the cases the user thought of) and rarely reject right code.
const TESTS_VERIFIER: Verifier = Verifier { detect: 0.85, false_alarm: 0.03 };

impl Competence {
    pub fn from_rows(rows: &[CalibrationRow]) -> Competence {
        let mut c = Competence::default();
        for r in rows {
            let Some(kind) = TaskKind::parse(&r.kind) else { continue };
            // How well the checks work is a property of the checks, so it is pooled over models.
            if r.strategy == CHECK_TESTS_WRONG || r.strategy == CHECK_TESTS_RIGHT {
                let s = if r.strategy == CHECK_TESTS_WRONG { &mut c.caught_tests } else { &mut c.alarms_tests };
                s.n += r.n as f64;
                s.passed += r.passed as f64;
                continue;
            }
            if r.strategy == CHECK_WRONG || r.strategy == CHECK_RIGHT {
                let s = if r.strategy == CHECK_WRONG { c.caught.entry(kind).or_default() } else { c.alarms.entry(kind).or_default() };
                s.n += r.n as f64;
                s.passed += r.passed as f64;
                continue;
            }
            let map = if r.strategy.starts_with("usage") { &mut c.usage } else { &mut c.graded };
            let s = map.entry((r.model_id.clone(), kind)).or_default();
            s.n += r.n as f64;
            s.passed += r.passed as f64;
        }
        c
    }

    /// How good the checks for this kind of task are at telling right from wrong: the built-in
    /// guess, replaced by what calibration measured as observations accumulate.
    pub fn verifier(&self, kind: TaskKind) -> Verifier {
        let prior = verifier(kind);
        let blend = |guess: f64, seen: Option<&Stat>| match seen {
            Some(s) if s.n > 0.0 => (guess * VERIFIER_PRIOR_WEIGHT + s.passed) / (VERIFIER_PRIOR_WEIGHT + s.n),
            _ => guess,
        };
        Verifier { detect: blend(prior.detect, self.caught.get(&kind)), false_alarm: blend(prior.false_alarm, self.alarms.get(&kind)) }
    }

    /// Observations behind `verifier(kind)`: (wrong answers seen, right answers seen).
    pub fn verifier_evidence(&self, kind: TaskKind) -> (u32, u32) {
        (self.caught.get(&kind).map(|s| s.n as u32).unwrap_or(0), self.alarms.get(&kind).map(|s| s.n as u32).unwrap_or(0))
    }

    /// Is this request one whose answer is checked by running tests it supplied?
    fn checked_by_tests(c: &Classification, can_run_code: bool) -> bool {
        c.has_tests && can_run_code && matches!(c.kind, TaskKind::Code | TaskKind::Debug) && c.language.as_deref().is_none_or(|l| l == "python")
    }

    /// How good the checks are for this particular request. A coding request that states its
    /// own tests is checked by running them, which is a different and much stronger check
    /// than the smoke test other code gets.
    pub fn verifier_for(&self, c: &Classification, can_run_code: bool) -> Verifier {
        if !Self::checked_by_tests(c, can_run_code) {
            return self.verifier(c.kind);
        }
        let blend = |guess: f64, seen: &Stat| if seen.n > 0.0 { (guess * VERIFIER_PRIOR_WEIGHT + seen.passed) / (VERIFIER_PRIOR_WEIGHT + seen.n) } else { guess };
        Verifier { detect: blend(TESTS_VERIFIER.detect, &self.caught_tests), false_alarm: blend(TESTS_VERIFIER.false_alarm, &self.alarms_tests) }
    }

    /// Observations behind `verifier_for`: (wrong answers seen, right answers seen).
    pub fn verifier_evidence_for(&self, c: &Classification, can_run_code: bool) -> (u32, u32) {
        if Self::checked_by_tests(c, can_run_code) { (self.caught_tests.n as u32, self.alarms_tests.n as u32) } else { self.verifier_evidence(c.kind) }
    }

    pub fn record(&mut self, model_id: &str, kind: TaskKind, passed: bool) {
        let s = self.graded.entry((model_id.to_string(), kind)).or_default();
        s.n += 1.0;
        s.passed += f64::from(u8::from(passed));
    }

    /// What model size alone suggests, before anything is measured. Rough by design: it only
    /// orders unknown models sensibly until calibration replaces it.
    pub fn prior(rank: f64, kind: TaskKind) -> f64 {
        let (at_2b, per_doubling) = match kind {
            TaskKind::Chat => (0.80, 0.05),
            TaskKind::Reason => (0.45, 0.11),
            TaskKind::Math => (0.40, 0.11),
            TaskKind::Code => (0.30, 0.13),
            TaskKind::Debug => (0.30, 0.13),
            TaskKind::Instruct => (0.50, 0.10),
            TaskKind::Extract => (0.65, 0.07),
            TaskKind::Grounded => (0.40, 0.11),
            TaskKind::Summarize => (0.60, 0.07),
            TaskKind::Create => (0.70, 0.05),
            TaskKind::Factual => (0.50, 0.08),
            TaskKind::Tools => (0.80, 0.04),
        };
        (at_2b + per_doubling * (rank.max(0.1) / 2.0).log2()).clamp(0.03, 0.97)
    }

    /// Expected chance that `model` gets a task of this kind right, and how many graded
    /// observations stand behind the figure.
    pub fn expect(&self, model_id: &str, rank: f64, kind: TaskKind) -> (f64, u32) {
        let prior = Self::prior(rank, kind);
        match self.graded.get(&(model_id.to_string(), kind)) {
            Some(s) if s.n > 0.0 => ((prior * PRIOR_WEIGHT + s.passed) / (PRIOR_WEIGHT + s.n), s.n as u32),
            _ => (prior, 0),
        }
    }

    /// Share of answers that passed their checks in real use (needs at least five).
    pub fn accept_rate(&self, model_id: &str, kind: TaskKind) -> Option<f64> {
        self.usage.get(&(model_id.to_string(), kind)).filter(|s| s.n >= 5.0).map(|s| s.passed / s.n)
    }
}

/// How good the checks for a kind of task are at telling right from wrong.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Verifier {
    /// Chance a wrong answer is caught.
    pub detect: f64,
    /// Chance a right answer is rejected.
    pub false_alarm: f64,
}

/// Verifier quality per task kind before anything is measured on the device: a cautious guess
/// (checks catch a minority of wrong answers and rarely reject right ones). Calibration
/// replaces it through `Competence::verifier`. Kinds without a mechanical check have none.
pub fn verifier(kind: TaskKind) -> Verifier {
    let (detect, false_alarm) = match kind {
        TaskKind::Code | TaskKind::Debug => (0.35, 0.03),
        TaskKind::Math => (0.25, 0.03),
        TaskKind::Extract => (0.30, 0.05),
        TaskKind::Grounded => (0.40, 0.10),
        TaskKind::Tools => (0.15, 0.02),
        _ => (0.0, 0.0),
    };
    Verifier { detect, false_alarm }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Rung {
    pub model_id: String,
    pub name: String,
    pub strategy: Strategy,
    /// Reasoning-token budget; 0 turns thinking off.
    pub think_budget: u32,
    /// Repair attempts on the same model after a failed check.
    pub repairs: u8,
    /// Cap on answer tokens (reasoning tokens come on top).
    pub max_tokens: u32,
    /// Expected chance of a right answer.
    pub p: f64,
    /// Graded observations behind `p` (0 = size-based estimate).
    pub evidence: u32,
    /// Expected seconds.
    pub seconds: f64,
    /// Programs to write and compare by running them on tests written from the request
    /// (Max mode, code). 1 means a single draft.
    #[serde(default = "one_sample")]
    pub samples: u8,
}

fn one_sample() -> u8 {
    1
}

/// Versions of a program Max mode writes and compares. Measured on the dev set (see
/// docs/MEASUREMENTS.md) against spending the same time on one longer-thought draft.
pub const CODE_SAMPLES: u8 = 4;
/// Typical length of the program that re-computes a quantitative answer, with an allowance for
/// the second program written when the first gives no evidence.
const PROGRAM_TOKENS: u32 = 260;

impl Rung {
    /// Key under which results of this configuration are stored.
    pub fn strategy_key(&self) -> String {
        if self.think_budget > 0 { format!("{}+think", self.strategy.as_str()) } else { self.strategy.as_str().to_string() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Considered {
    pub model_id: String,
    pub name: String,
    pub p: f64,
    pub evidence: u32,
    pub seconds: f64,
    pub fits: bool,
    pub chosen: bool,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Plan {
    pub kind: TaskKind,
    pub mode: Mode,
    pub rungs: Vec<Rung>,
    pub considered: Vec<Considered>,
    /// Plain-language reasons for the route card.
    pub notes: Vec<String>,
    pub expected_p: f64,
    pub expected_seconds: f64,
}

#[derive(Debug, Clone)]
pub struct PlanInput<'a> {
    pub classification: &'a Classification,
    pub mode: Mode,
    pub candidates: &'a [Candidate],
    pub competence: &'a Competence,
    pub prompt_tokens: usize,
    /// Running on battery power.
    pub on_battery: bool,
    /// Battery saver is on, or charge is low.
    pub battery_saver: bool,
    /// The user fixed the model for this conversation.
    pub pinned: Option<&'a str>,
    /// Sandbox and interpreter are available for code checks.
    pub can_run_code: bool,
}

fn answer_cap(kind: TaskKind, difficulty: Difficulty) -> u32 {
    let base = match kind {
        TaskKind::Chat => 1024,
        TaskKind::Reason | TaskKind::Math => 1024,
        TaskKind::Code | TaskKind::Debug | TaskKind::Create => 2048,
        TaskKind::Instruct | TaskKind::Factual | TaskKind::Tools => 512,
        TaskKind::Extract => 1024,
        TaskKind::Grounded | TaskKind::Summarize => 768,
    };
    if difficulty == Difficulty::High { base * 3 / 2 } else { base }
}

/// Strategy, thinking budget and repair attempts for a model on a kind of task.
fn configure(kind: TaskKind, mode: Mode, difficulty: Difficulty, c: &Candidate, can_run_code: bool) -> (Strategy, u32, u8) {
    let think = |tokens: u32| if c.thinking { tokens } else { 0 };
    let hard = difficulty == Difficulty::High;
    match (kind, mode) {
        (TaskKind::Reason, Mode::Speed) => (Strategy::Direct, 0, 0),
        // Max gives a puzzle answer whose written arithmetic is wrong one more look.
        (TaskKind::Reason, Mode::Balanced) => (Strategy::Direct, think(if hard { 1024 } else { 640 }), 0),
        (TaskKind::Reason, Mode::Max) => (Strategy::Direct, think(2048), 1),

        (TaskKind::Math, Mode::Speed) => (Strategy::Direct, 0, 0),
        (TaskKind::Math, Mode::Balanced) if c.tools => (Strategy::Calc, 0, 1),
        (TaskKind::Math, Mode::Balanced) => (Strategy::Direct, think(640), 1),
        (TaskKind::Math, Mode::Max) if c.tools => (Strategy::Calc, think(1024), 2),
        (TaskKind::Math, Mode::Max) => (Strategy::Direct, think(2048), 2),

        (TaskKind::Code | TaskKind::Debug, _) if !can_run_code => (Strategy::Direct, if mode == Mode::Max { think(1536) } else { 0 }, 0),
        (TaskKind::Code | TaskKind::Debug, Mode::Speed) => (Strategy::CodeCheck, 0, 0),
        (TaskKind::Code | TaskKind::Debug, Mode::Balanced) => (Strategy::CodeCheck, 0, 1),
        (TaskKind::Code | TaskKind::Debug, Mode::Max) => (Strategy::CodeCheck, think(1536), 2),

        (TaskKind::Extract, Mode::Max) => (Strategy::Structured, 0, 1),
        (TaskKind::Extract, _) => (Strategy::Structured, 0, 0),

        (TaskKind::Grounded, Mode::Max) => (Strategy::Grounded, think(768), 0),
        (TaskKind::Grounded | TaskKind::Summarize, _) => (Strategy::Grounded, 0, 0),

        (TaskKind::Instruct, Mode::Max) => (Strategy::Direct, think(512), 0),
        (_, _) => (Strategy::Direct, 0, 0),
    }
}

fn seconds(c: &Candidate, prompt_tokens: usize, answer_tokens: u32, think_budget: u32) -> f64 {
    let load = if c.loaded { 0.0 } else { c.load_s };
    // Reasoning rarely uses its whole budget; 60% is the working assumption until measured.
    let generated = answer_tokens as f64 + 0.6 * think_budget as f64;
    load + prompt_tokens as f64 / c.prompt_tps.max(1.0) + generated / c.gen_tps.max(0.1)
}

fn chain_value(chain: &[&Rung], v: Verifier, accept_override: &[Option<f64>]) -> (f64, f64) {
    let last = chain.len() - 1;
    let (mut p, mut t) = (chain[last].p, chain[last].seconds);
    for j in (0..last).rev() {
        let r = chain[j];
        let modelled = r.p * (1.0 - v.false_alarm) + (1.0 - r.p) * (1.0 - v.detect);
        // Where real use has shown how often this model's answers pass their checks, trust that.
        let accept = accept_override[j].unwrap_or(modelled).clamp(0.0, 1.0);
        p = r.p * (1.0 - v.false_alarm) + (1.0 - accept) * p;
        t = r.seconds + (1.0 - accept) * t;
    }
    (p.clamp(0.0, 1.0), t)
}

fn percent(p: f64) -> String {
    format!("{:.0}%", p * 100.0)
}

fn duration(s: f64) -> String {
    if s < 90.0 { format!("{:.0} s", s.max(1.0)) } else { format!("{:.1} min", s / 60.0) }
}

/// Build the plan. Fails only when no installed model can be loaded.
pub fn plan(input: &PlanInput) -> Option<Plan> {
    let kind = input.classification.kind;
    let difficulty = input.classification.difficulty;
    let mut notes: Vec<String> = Vec::new();
    // Waiting is felt most in conversation, least while a hard problem is being worked on.
    // Code is the other way round: a program that looks right and is not costs the user more
    // time to find and fix than the wait for a stronger model, so a second counts for half.
    let urgency = match kind {
        TaskKind::Chat => 3.0,
        TaskKind::Factual | TaskKind::Instruct => 2.0,
        TaskKind::Create | TaskKind::Summarize => 1.5,
        TaskKind::Code | TaskKind::Debug => 0.5,
        _ => 1.0,
    };
    let mut price = input.mode.time_price() * urgency * if difficulty == Difficulty::Low { 1.5 } else { 1.0 };
    if input.battery_saver {
        price *= 4.0;
        notes.push("Battery saver: lighter models are preferred.".into());
    } else if input.on_battery {
        price *= 2.0;
        notes.push("On battery: lighter models are preferred.".into());
    }

    let mut sorted: Vec<&Candidate> = input.candidates.iter().collect();
    sorted.sort_by(|a, b| a.rank.partial_cmp(&b.rank).unwrap_or(std::cmp::Ordering::Equal));

    let build = |c: &Candidate| -> Rung {
        let (strategy, think_budget, repairs) = configure(kind, input.mode, difficulty, c, input.can_run_code);
        let (p, evidence) = input.competence.expect(&c.model_id, c.rank, kind);
        let typical = kind.typical_output_tokens() * if difficulty == Difficulty::High { 2 } else { 1 };
        let samples = if kind == TaskKind::Code && input.mode == Mode::Max && strategy == Strategy::CodeCheck { CODE_SAMPLES } else { 1 };
        // Extra versions are written without thinking; the tests that judge them are about
        // as long as one answer.
        let extra = typical * u32::from(samples.saturating_sub(1))
            + if strategy == Strategy::CodeCheck && kind == TaskKind::Code { typical } else { 0 }
            // The program that works a quantitative answer out a second way.
            + if matches!(kind, TaskKind::Math | TaskKind::Reason) && input.can_run_code { PROGRAM_TOKENS } else { 0 };
        Rung {
            model_id: c.model_id.clone(),
            name: c.name.clone(),
            strategy,
            think_budget,
            repairs,
            max_tokens: answer_cap(kind, difficulty),
            p,
            evidence,
            // A model that always reasons spends its lowest level's reasoning on every answer.
            seconds: seconds(c, input.prompt_tokens, typical + extra + if think_budget == 0 { c.reasoning_floor } else { 0 }, think_budget),
            samples,
        }
    };

    let mut considered: Vec<Considered> = sorted
        .iter()
        .map(|c| {
            let r = build(c);
            Considered { model_id: c.model_id.clone(), name: c.name.clone(), p: r.p, evidence: r.evidence, seconds: r.seconds, fits: c.fits, chosen: false, note: c.fit_note.clone() }
        })
        .collect();

    let usable: Vec<&Candidate> = sorted.iter().copied().filter(|c| c.fits && c.ctx as usize > input.prompt_tokens + 64).collect();
    for c in sorted.iter().filter(|c| c.fits && c.ctx as usize <= input.prompt_tokens + 64) {
        if let Some(entry) = considered.iter_mut().find(|e| e.model_id == c.model_id) {
            entry.note = Some("the conversation no longer fits its context window".into());
        }
    }
    if usable.is_empty() {
        return None;
    }

    let rungs: Vec<Rung> = if let Some(pinned) = input.pinned.and_then(|id| usable.iter().find(|c| c.model_id == id)) {
        notes.push(format!("{} was chosen by hand, so no other model is tried.", pinned.name));
        vec![build(pinned)]
    } else {
        if input.pinned.is_some() {
            notes.push("The pinned model cannot be loaded right now, so the plan was made without it.".into());
        }
        let all: Vec<Rung> = usable.iter().map(|c| build(c)).collect();
        let v = input.competence.verifier_for(input.classification, input.can_run_code);
        let max_len = input.mode.max_rungs().min(all.len());
        let mut best: Option<(f64, Vec<usize>)> = None;
        // Candidates are few (the models installed on one device), so every ascending chain
        // is scored.
        for mask in 1u32..(1u32 << all.len().min(12)) {
            let picks: Vec<usize> = (0..all.len().min(12)).filter(|i| mask & (1 << i) != 0).collect();
            if picks.len() > max_len {
                continue;
            }
            let chain: Vec<&Rung> = picks.iter().map(|i| &all[*i]).collect();
            let overrides: Vec<Option<f64>> = if v.detect > 0.0 { chain.iter().map(|r| input.competence.accept_rate(&r.model_id, kind)).collect() } else { vec![None; chain.len()] };
            let (p, t) = chain_value(&chain, v, &overrides);
            let utility = p - price * t;
            let better = match &best {
                None => true,
                Some((u, picked)) => utility > *u + 1e-9 || ((utility - *u).abs() <= 1e-9 && picks.len() < picked.len()),
            };
            if better {
                best = Some((utility, picks));
            }
        }
        let picks = best.map(|(_, p)| p).unwrap_or_else(|| vec![0]);
        picks.into_iter().map(|i| all[i].clone()).collect()
    };

    let v = input.competence.verifier_for(input.classification, input.can_run_code);
    let refs: Vec<&Rung> = rungs.iter().collect();
    let (expected_p, expected_seconds) = chain_value(&refs, v, &vec![None; refs.len()]);
    for entry in considered.iter_mut() {
        entry.chosen = rungs.iter().any(|r| r.model_id == entry.model_id);
        if !entry.fits && entry.note.is_none() {
            entry.note = Some("does not fit in memory right now".into());
        }
    }

    let first = &rungs[0];
    let basis = if first.evidence > 0 { format!("measured on {} calibration tasks", first.evidence) } else { "estimated from model size until calibrated".into() };
    notes.push(format!("{} starts: about {} expected for {} ({}), roughly {}.", first.name, percent(first.p), kind.label(), basis, duration(first.seconds)));
    if rungs.len() > 1 {
        let names: Vec<&str> = rungs[1..].iter().map(|r| r.name.as_str()).collect();
        notes.push(format!("If a check fails, the task moves to {}.", names.join(", then ")));
    }
    if let Some(skipped) = considered.iter().filter(|c| !c.chosen && c.fits).max_by(|a, b| a.p.partial_cmp(&b.p).unwrap_or(std::cmp::Ordering::Equal)) {
        if skipped.p > first.p + 0.02 && rungs.len() == 1 {
            notes.push(format!("{} would be about {} but roughly {}; not worth the wait in {} mode.", skipped.name, percent(skipped.p), duration(skipped.seconds), input.mode.as_str()));
        }
    }

    Some(Plan { kind, mode: input.mode, rungs, considered, notes, expected_p, expected_seconds })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::route::classify::{ClassifyInput, classify};

    fn cand(id: &str, rank: f64, tps: f64) -> Candidate {
        Candidate { model_id: id.into(), name: id.into(), rank, fits: true, fit_note: None, loaded: true, gen_tps: tps, prompt_tps: tps * 10.0, load_s: 4.0, tools: true, thinking: true, ctx: 8192, reasoning_floor: 0 }
    }

    fn ladder() -> Vec<Candidate> {
        vec![cand("pebble", 2.0, 11.0), cand("cobble", 4.0, 6.0), cand("boulder", 9.0, 3.0)]
    }

    fn competence(rows: &[(&str, TaskKind, u32, u32)]) -> Competence {
        let mut c = Competence::default();
        for (model, kind, n, passed) in rows {
            for i in 0..*n {
                c.record(model, *kind, i < *passed);
            }
        }
        c
    }

    fn make(text: &str, mode: Mode, cands: &[Candidate], comp: &Competence) -> Plan {
        let cls = classify(&ClassifyInput { text, studio: "chat", ..Default::default() });
        plan(&PlanInput { classification: &cls, mode, candidates: cands, competence: comp, prompt_tokens: 60, on_battery: false, battery_saver: false, pinned: None, can_run_code: true }).unwrap()
    }

    #[test]
    fn easy_requests_stay_on_the_small_model() {
        let comp = competence(&[("pebble", TaskKind::Chat, 10, 9), ("cobble", TaskKind::Chat, 10, 9), ("boulder", TaskKind::Chat, 10, 10)]);
        let p = make("hi, how are you?", Mode::Balanced, &ladder(), &comp);
        assert_eq!(p.kind, TaskKind::Chat);
        assert_eq!(p.rungs.len(), 1);
        assert_eq!(p.rungs[0].model_id, "pebble");
        assert_eq!(p.rungs[0].think_budget, 0);
    }

    #[test]
    fn hard_reasoning_goes_to_a_stronger_model_when_it_is_worth_it() {
        let comp = competence(&[("pebble", TaskKind::Reason, 12, 3), ("cobble", TaskKind::Reason, 12, 8), ("boulder", TaskKind::Reason, 12, 9)]);
        let text = "Ann is taller than Ben. Ben is taller than Cy. Dee is shorter than Cy. Who is the shortest, and who is exactly one place above them?";
        let balanced = make(text, Mode::Balanced, &ladder(), &comp);
        assert_eq!(balanced.rungs[0].model_id, "cobble", "{:#?}", balanced.notes);
        assert!(balanced.rungs[0].think_budget > 0);
        let speed = make(text, Mode::Speed, &ladder(), &comp);
        assert_eq!(speed.rungs[0].model_id, "pebble");
        assert_eq!(speed.rungs[0].think_budget, 0);
        let max = make(text, Mode::Max, &ladder(), &comp);
        assert_eq!(max.rungs[0].model_id, "boulder");
        assert!(max.notes.iter().any(|n| n.contains("measured on 12 calibration tasks")));
    }

    #[test]
    fn checkable_tasks_start_small_and_escalate() {
        // Code can be checked by running it, so a cheap first attempt is worth making.
        let comp = competence(&[("pebble", TaskKind::Code, 10, 4), ("cobble", TaskKind::Code, 10, 6), ("boulder", TaskKind::Code, 10, 8)]);
        let p = make("Write a Python function that merges two sorted lists.", Mode::Balanced, &ladder(), &comp);
        assert_eq!(p.kind, TaskKind::Code);
        assert!(p.rungs.len() >= 2, "{:#?}", p.rungs);
        assert!(p.rungs.windows(2).all(|w| w[0].seconds <= w[1].seconds), "chain runs from cheap to costly");
        assert_eq!(p.rungs[0].strategy, Strategy::CodeCheck);
        assert!(p.notes.iter().any(|n| n.contains("If a check fails")));
        assert!(p.expected_p >= p.rungs[0].p);
    }

    #[test]
    fn balanced_code_waits_for_a_much_better_model_where_chat_would_not() {
        // As measured on a four-core CPU: a small model right 40% of the time on code, a large
        // one right 93% of the time at about four times the wait; both right on simple facts.
        let comp = competence(&[("pebble", TaskKind::Code, 14, 6), ("boulder", TaskKind::Code, 14, 13), ("pebble", TaskKind::Factual, 12, 11), ("boulder", TaskKind::Factual, 12, 12)]);
        let cands = vec![cand("pebble", 2.0, 11.0), cand("boulder", 20.0, 3.0)];
        let code = make("Write a Python function that merges overlapping intervals.", Mode::Balanced, &cands, &comp);
        assert_eq!(code.kind, TaskKind::Code);
        assert!(code.expected_p > 0.85, "{:#?}", code.rungs);
        assert_eq!(code.rungs.last().map(|r| r.model_id.as_str()), Some("boulder"));
        let fact = make("What is the capital of Australia?", Mode::Balanced, &cands, &comp);
        assert_eq!(fact.rungs[0].model_id, "pebble");
        // Speed mode still prefers the quick answer for code.
        let quick = make("Write a Python function that merges overlapping intervals.", Mode::Speed, &cands, &comp);
        assert_eq!(quick.rungs[0].model_id, "pebble");
    }

    #[test]
    fn memory_battery_and_pinning_are_respected() {
        let comp = competence(&[("pebble", TaskKind::Reason, 12, 4), ("cobble", TaskKind::Reason, 12, 8), ("boulder", TaskKind::Reason, 12, 11)]);
        let text = "If all bloops are razzies and some razzies are lazzies, must some bloops be lazzies? Explain why, step by step.";
        let mut cands = ladder();
        cands[2].fits = false;
        cands[2].fit_note = Some("needs 6.1 GB, 3.2 GB free".into());
        let cls = classify(&ClassifyInput { text, studio: "chat", ..Default::default() });
        let base = PlanInput { classification: &cls, mode: Mode::Max, candidates: &cands, competence: &comp, prompt_tokens: 80, on_battery: false, battery_saver: false, pinned: None, can_run_code: true };
        let p = plan(&base).unwrap();
        assert_eq!(p.rungs[0].model_id, "cobble");
        let skipped = p.considered.iter().find(|c| c.model_id == "boulder").unwrap();
        assert!(!skipped.fits && !skipped.chosen && skipped.note.as_deref() == Some("needs 6.1 GB, 3.2 GB free"));

        let saver = plan(&PlanInput { mode: Mode::Balanced, battery_saver: true, ..base.clone() }).unwrap();
        let mains = plan(&PlanInput { mode: Mode::Balanced, ..base.clone() }).unwrap();
        assert!(saver.expected_seconds <= mains.expected_seconds);
        assert!(saver.notes.iter().any(|n| n.contains("Battery saver")));

        let pinned = plan(&PlanInput { pinned: Some("pebble"), ..base.clone() }).unwrap();
        assert_eq!(pinned.rungs.len(), 1);
        assert_eq!(pinned.rungs[0].model_id, "pebble");

        let none: Vec<Candidate> = cands.iter().cloned().map(|mut c| { c.fits = false; c }).collect();
        assert!(plan(&PlanInput { candidates: &none, ..base }).is_none());
    }

    #[test]
    fn requests_with_their_own_tests_are_checked_by_running_them() {
        let text = "Write a Python function `clamp(x, lo, hi)`.\n\n```python\nassert clamp(5, 0, 3) == 3\nassert clamp(-1, 0, 3) == 0\n```";
        let cls = classify(&ClassifyInput { text, studio: "chat", ..Default::default() });
        assert_eq!(cls.kind, TaskKind::Code);
        assert!(cls.has_tests, "{:?}", cls.signals);
        let mut plain = cls.clone();
        plain.has_tests = false;

        // Before anything is measured: the built-in guess for this stronger check.
        let none = Competence::default();
        assert_eq!(none.verifier_for(&cls, true), TESTS_VERIFIER);
        assert_eq!(none.verifier_for(&plain, true), verifier(TaskKind::Code));
        // Without a sandbox the tests cannot run, so the request gets no credit for them.
        assert_eq!(none.verifier_for(&cls, false), verifier(TaskKind::Code));
        // Code in another language is not run by this check.
        let mut rust = cls.clone();
        rust.language = Some("rust".into());
        assert_eq!(none.verifier_for(&rust, true), verifier(TaskKind::Code));

        // Measured results replace the guess, separately from the smoke test's.
        let rows = vec![
            CalibrationRow { model_id: "m".into(), kind: "code".into(), strategy: CHECK_TESTS_WRONG.into(), n: 4, passed: 4, mean_ms: 0.0, measured_at: 0 },
            CalibrationRow { model_id: "m".into(), kind: "code".into(), strategy: CHECK_WRONG.into(), n: 6, passed: 0, mean_ms: 0.0, measured_at: 0 },
        ];
        let c = Competence::from_rows(&rows);
        assert!((c.verifier_for(&cls, true).detect - (TESTS_VERIFIER.detect * 4.0 + 4.0) / 8.0).abs() < 1e-9);
        assert!((c.verifier_for(&plain, true).detect - (verifier(TaskKind::Code).detect * 4.0) / 10.0).abs() < 1e-9);
        assert_eq!(c.verifier_evidence_for(&cls, true), (4, 0));
        assert_eq!(c.verifier_evidence_for(&plain, true), (6, 0));

        // A check that catches more wrong answers makes trying the small model first worth more.
        let comp = competence(&[("pebble", TaskKind::Code, 10, 4), ("cobble", TaskKind::Code, 10, 6), ("boulder", TaskKind::Code, 10, 8)]);
        let cands = ladder();
        let input = |c| PlanInput { classification: c, mode: Mode::Balanced, candidates: &cands, competence: &comp, prompt_tokens: 60, on_battery: false, battery_saver: false, pinned: None, can_run_code: true };
        let with_tests = plan(&input(&cls)).unwrap();
        let without = plan(&input(&plain)).unwrap();
        assert!(with_tests.expected_p > without.expected_p, "{} vs {}", with_tests.expected_p, without.expected_p);
    }

    #[test]
    fn unmeasured_models_fall_back_to_a_size_prior() {
        let comp = Competence::default();
        let (small, n) = comp.expect("x", 0.8, TaskKind::Code);
        let (big, _) = comp.expect("y", 9.0, TaskKind::Code);
        assert_eq!(n, 0);
        assert!(small < big);
        let mut c = Competence::default();
        for _ in 0..20 {
            c.record("x", TaskKind::Code, true);
        }
        assert!(c.expect("x", 0.8, TaskKind::Code).0 > 0.85);
        let rows = vec![CalibrationRow { model_id: "m".into(), kind: "code".into(), strategy: "usage:code_check".into(), n: 8, passed: 6, mean_ms: 0.0, measured_at: 0 }];
        let c = Competence::from_rows(&rows);
        assert_eq!(c.accept_rate("m", TaskKind::Code), Some(0.75));
        assert_eq!(c.expect("m", 2.0, TaskKind::Code).1, 0);
    }
}
