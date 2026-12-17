//! Running a routed turn: generate, check, repair, escalate.
//!
//! The planner produces an ordered chain of rungs. This module walks it. Each rung generates
//! a draft with its strategy; Assay checks the draft; a failed check leads to a repair attempt
//! on the same model (with the failure as feedback) or to the next rung. Whatever happens is
//! written to the route card, including answers that are returned although a check failed.

use crate::assay::audit;
use crate::assay::calc;
use crate::assay::code::{self, CodeRunner};
use crate::assay::grade::extract_json;
use crate::assay::probe;
use crate::assay::{instruct, program};
use crate::assay::Check;
use crate::context::{self, Identity, Parts};
use crate::engine::{ChatMessage, ChatOutcome, ChatRequest, Confidence, Delta, Engine, Finish, Sampling, Thinking, ToolCall, ToolSpec};
use crate::error::{Error, Result};
use crate::retrieve::check_citations;
use crate::route::{Answered, Classification, Plan, RouteCard, Rung, SourceRef, Stage, StageOutcome, Strategy, TaskKind};
use crate::workspace::Approval;
use async_trait::async_trait;
use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::Instant;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio_util::sync::CancellationToken;

/// Where the turn runner gets engines from. The app implements this with the model pool.
#[async_trait]
pub trait Models: Send + Sync {
    /// Load (or reuse) the engine for a model.
    async fn engine(&self, model_id: &str) -> Result<Arc<dyn Engine>>;
    async fn is_loaded(&self, model_id: &str) -> bool;
    fn identity(&self, model_id: &str) -> Identity;
}

/// What happens during a turn, in order. Sent to the interface as server-sent events.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TurnEvent {
    /// The plan, before any model runs.
    Plan { card: Box<RouteCard> },
    /// A model has to be loaded first.
    Loading { model_id: String, name: String },
    /// A rung starts generating.
    Stage { index: usize, model_id: String, name: String, strategy: String, attempt: u8 },
    Reasoning { text: String },
    Text { text: String },
    /// Discard the text streamed so far: the draft is being corrected or handed on.
    Reset { reason: String },
    Check { check: Check },
    ToolCall { name: String, arguments: String },
    ToolResult { name: String, result: String },
    /// Agent turns: the assistant is waiting for the user to allow or refuse an action.
    Approval { request: Box<Approval> },
    /// Agent turns: a pending request was answered (allow, deny, allow_always) or withdrawn.
    ApprovalResolved { id: String, decision: String },
}

/// Mean-logprob floors below which an answer counts as unsure, per model and kind. A model's
/// calibration can switch the check off for a kind (stored as `null`); a kind it has not
/// decided on uses the default.
#[derive(Debug, Clone, Default)]
pub struct Floors(pub HashMap<String, Option<f64>>);

/// The setting the floors are stored under.
pub const FLOORS_SETTING: &str = "floors";

impl Floors {
    pub fn key(model_id: &str, kind: TaskKind) -> String {
        format!("{model_id}|{}", kind.as_str())
    }

    /// The default floor for a kind. Only kinds where token confidence was found to track
    /// correctness have one; the values were measured on the Qwen3.5 models.
    pub fn default_for(kind: TaskKind) -> Option<f64> {
        match kind {
            TaskKind::Grounded => Some(-0.25),
            TaskKind::Extract => Some(-0.08),
            _ => None,
        }
    }

    /// The floor for this model and kind: what its calibration decided, or the default.
    pub fn get(&self, model_id: &str, kind: TaskKind) -> Option<f64> {
        match self.0.get(&Self::key(model_id, kind)) {
            Some(decided) => *decided,
            None => Self::default_for(kind),
        }
    }
}

pub struct TurnInput<'a> {
    pub parts: Parts<'a>,
    pub classification: Classification,
    pub plan: Plan,
    /// Tools supplied by the caller. Calls to them are returned, not executed.
    pub tools: Vec<ToolSpec>,
    /// Schema the reply must follow, when the caller supplied one.
    pub json_schema: Option<Value>,
    pub seed: Option<u64>,
    /// Caller's cap on answer tokens; the plan's cap applies otherwise.
    pub max_tokens: Option<u32>,
    pub retrieval: Option<String>,
    pub floors: Floors,
}

#[derive(Debug, Clone)]
pub struct TurnOutput {
    pub content: String,
    pub reasoning: String,
    pub tool_calls: Vec<ToolCall>,
    pub finish: Finish,
    pub card: RouteCard,
}

/// The exact calculator offered to models for arithmetic.
pub fn calculator_spec() -> ToolSpec {
    ToolSpec {
        name: "calculator".into(),
        description: "Evaluate an arithmetic expression exactly. Supports + - * / ^ %, parentheses, sqrt(), and percentages such as '18.5% of 2340'.".into(),
        parameters: json!({
            "type": "object",
            "properties": {"expression": {"type": "string", "description": "The expression to evaluate, for example (3 * 18) + 2 * 45"}},
            "required": ["expression"]
        }),
    }
}

/// Whether `text` states the calculator result `result`: the same number (thousands commas and
/// trailing zeros aside), or the result rounded to the decimals the text writes.
fn states_number(text: &str, result: &str) -> bool {
    static NUMBER: OnceLock<Regex> = OnceLock::new();
    let re = NUMBER.get_or_init(|| Regex::new(r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?").expect("number pattern"));
    fn canonical(n: &str) -> String {
        let n = n.trim_start_matches('-').replace(',', "");
        if n.contains('.') { n.trim_end_matches('0').trim_end_matches('.').to_string() } else { n }
    }
    let want = canonical(result);
    if want.is_empty() {
        return false;
    }
    let exact: Option<f64> = want.parse().ok();
    re.find_iter(text).any(|m| {
        let got = canonical(m.as_str());
        if got == want {
            return true;
        }
        // Rounded: "33.33" for 33.3333…, but never a bare integer for a fraction.
        let decimals = got.split_once('.').map_or(0, |(_, d)| d.len());
        match (exact, got.parse::<f64>()) {
            (Some(r), Ok(g)) if decimals > 0 => {
                let scale = 10f64.powi(decimals as i32);
                ((r.abs() * scale).round() / scale - g).abs() < 0.5 / scale
            }
            _ => false,
        }
    })
}

/// Run the calculator tool on raw JSON arguments. Errors come back as text for the model.
pub fn run_calculator(arguments: &str) -> String {
    let expression = serde_json::from_str::<Value>(arguments).ok().and_then(|v| v.get("expression").and_then(|e| e.as_str()).map(str::to_string));
    match expression {
        Some(e) => calc::evaluate_to_string(&e).unwrap_or_else(|err| format!("error: {err}")),
        None => "error: pass the calculation as {\"expression\": \"...\"}".into(),
    }
}

#[derive(Debug, Clone, Default)]
struct Draft {
    content: String,
    reasoning: String,
    tool_calls: Vec<ToolCall>,
    finish: Option<Finish>,
    prompt_tokens: u32,
    cached_tokens: u32,
    completion_tokens: u32,
    gen_ms: f64,
    prompt_ms: f64,
    ms: u64,
    confidence: Option<Confidence>,
    /// Expressions the calculator evaluated for this draft, with their exact results.
    calculations: Vec<(String, String)>,
}

impl Draft {
    fn absorb(&mut self, o: ChatOutcome) {
        self.content = o.content;
        if !o.reasoning.is_empty() {
            if !self.reasoning.is_empty() {
                self.reasoning.push('\n');
            }
            self.reasoning.push_str(&o.reasoning);
        }
        self.tool_calls = o.tool_calls;
        self.finish = Some(o.finish);
        // The first round's prompt is the real cost; later rounds re-use the cache.
        self.prompt_tokens = self.prompt_tokens.max(o.usage.prompt_tokens);
        self.cached_tokens = self.cached_tokens.max(o.usage.cached_tokens);
        self.completion_tokens += o.usage.completion_tokens;
        self.gen_ms += o.timings.gen_ms;
        self.prompt_ms += o.timings.prompt_ms;
        self.ms += o.wall_ms;
        self.confidence = o.confidence;
    }

    fn gen_tps(&self) -> f64 {
        if self.gen_ms > 0.0 { self.completion_tokens as f64 / (self.gen_ms / 1000.0) } else { 0.0 }
    }

    fn prompt_tps(&self) -> f64 {
        let fresh = self.prompt_tokens.saturating_sub(self.cached_tokens);
        if self.prompt_ms > 0.0 && fresh > 0 { fresh as f64 / (self.prompt_ms / 1000.0) } else { 0.0 }
    }
}

/// What the code check needs to write probes on demand: the engine of the rung being
/// checked, and the turn's probes so far (by which model, and the tests if any were usable).
/// Development switch for measuring what one check is worth: `WAYSTONE_EXPERIMENT` holds
/// comma-separated flags (`no-probes`, `no-program`) that turn a check off for A/B runs. Unset
/// in normal use.
fn experiment(flag: &str) -> bool {
    std::env::var("WAYSTONE_EXPERIMENT").is_ok_and(|v| v.split(',').any(|f| f.trim() == flag))
}

struct Probing<'a> {
    engine: &'a dyn Engine,
    slot: &'a mut Option<(String, Option<String>)>,
    events: &'a Option<UnboundedSender<TurnEvent>>,
    cancel: &'a CancellationToken,
}

#[derive(Default)]
struct Verdict {
    checks: Vec<Check>,
    /// What to tell the model so it can correct the draft, when the failure is of that kind.
    feedback: Option<String>,
    /// Finer than the failed-check count: probe crashes and disagreements, so that among
    /// failed drafts the one that did better on the tests is kept.
    penalty: i64,
}

impl Verdict {
    fn accepted(&self) -> bool {
        self.checks.iter().all(|c| c.passed)
    }
}

pub struct TurnRunner {
    models: Arc<dyn Models>,
    code: CodeRunner,
}

fn sampling_for(kind: TaskKind, thinking: bool) -> Sampling {
    match kind {
        TaskKind::Create => Sampling::CREATIVE,
        TaskKind::Chat => Sampling::CHAT,
        _ if thinking => Sampling::THINK,
        _ => Sampling::PRECISE,
    }
}

/// Rules for code that will be run, which keep small models from spending their length budget
/// (and the user's time: a 4B model writes about 7 tokens a second on a laptop CPU) on
/// docstrings, narrated reasoning and usage examples. Experimental (`WAYSTONE_EXPERIMENT=lean-code`)
/// until an A/B on the coding development set shows it does not cost correctness.
pub const LEAN_CODE: &str = "Keep the code lean: no docstrings, no comments that explain your reasoning, and no example calls, print() or input() unless they are asked for. Keep the names and parameters the request gives.";

fn guidance_for(rung: &Rung, classification: &Classification, base: &str) -> String {
    let code_rules = if experiment("lean-code") {
        format!("Code you write will be run to check it: give complete code in one fenced block with a language tag. {LEAN_CODE}")
    } else {
        "Code you write will be run to check it: give complete code in one fenced block with a language tag.".to_string()
    };
    let extra = match rung.strategy {
        Strategy::Calc => "A calculator tool is available. Use it for every calculation instead of doing arithmetic yourself, then state the result.",
        Strategy::CodeCheck => code_rules.as_str(),
        Strategy::Structured if classification.only_json => "Reply with the JSON only: no explanation and no code fence.",
        _ => "",
    };
    match (base.trim().is_empty(), extra.is_empty()) {
        (true, _) => extra.to_string(),
        (false, true) => base.trim().to_string(),
        (false, false) => format!("{}\n{extra}", base.trim()),
    }
}

fn percent_of(logprob: f64) -> String {
    format!("{:.0}%", logprob.exp() * 100.0)
}

impl TurnRunner {
    pub fn new(models: Arc<dyn Models>, code: CodeRunner) -> TurnRunner {
        TurnRunner { models, code }
    }

    pub fn code_runner(&self) -> &CodeRunner {
        &self.code
    }

    /// One generation, streamed to the interface.
    pub(crate) async fn chat(&self, engine: &dyn Engine, req: ChatRequest, events: &Option<UnboundedSender<TurnEvent>>, cancel: &CancellationToken) -> Result<ChatOutcome> {
        let Some(events) = events else {
            return engine.chat(req, None, cancel.clone()).await;
        };
        let (tx, mut rx) = unbounded_channel::<Delta>();
        let out = events.clone();
        let forward = tokio::spawn(async move {
            while let Some(delta) = rx.recv().await {
                let event = match delta {
                    Delta::Text(text) => TurnEvent::Text { text },
                    Delta::Reasoning(text) => TurnEvent::Reasoning { text },
                };
                if out.send(event).is_err() {
                    break;
                }
            }
        });
        let result = engine.chat(req, Some(tx), cancel.clone()).await;
        // Everything streamed must reach the interface before the checks that follow.
        let _ = forward.await;
        result
    }

    /// Probes apply to Python code checked by running it, new code or a fix, when the request
    /// carries no tests of its own (those are exact, and are run instead).
    fn wants_probes(&self, input: &TurnInput<'_>, rung: &Rung) -> bool {
        matches!(input.classification.kind, TaskKind::Code | TaskKind::Debug) && rung.strategy == Strategy::CodeCheck && self.code.python_unavailable().is_none() && !experiment("no-probes")
    }

    /// The code a bug report quotes, which checks compare a fix against.
    fn original_code(input: &TurnInput<'_>) -> Option<String> {
        (input.classification.kind == TaskKind::Debug).then(|| code::request_code(input.parts.user)).flatten()
    }

    /// Ask `engine` for tests written from the request alone. `None` when too few came back.
    async fn write_probes(&self, engine: &dyn Engine, input: &TurnInput<'_>, events: &Option<UnboundedSender<TurnEvent>>, cancel: &CancellationToken) -> Option<String> {
        let hints = code::prompt_hints(input.parts.user);
        let (system, user) = probe::writer_prompt(input.parts.user, &hints.names);
        if let Some(ev) = events {
            let _ = ev.send(TurnEvent::ToolCall { name: "write_tests".into(), arguments: "{}".into() });
        }
        let mut req = ChatRequest::new(vec![ChatMessage::system(system), ChatMessage::user(user)]);
        req.max_tokens = 700;
        req.sampling = Sampling::PRECISE;
        req.thinking = Thinking::Off;
        req.seed = input.seed;
        let reply = self.chat(engine, req, &None, cancel).await.ok()?;
        let tests = probe::parse_reply(&reply.content);
        let units = probe::count_units(&tests);
        if let Some(ev) = events {
            let _ = ev.send(TurnEvent::ToolResult { name: "write_tests".into(), result: format!("{units} tests") });
        }
        (units >= 2).then_some(tests)
    }

    /// Quantitative questions are worked out a second time by a program when Python can run.
    ///
    /// Logic puzzles can also be solved a second time by a program that searches every
    /// arrangement, but that is off unless the `search` experiment is set: on the 18 puzzles of
    /// the reasoning development set the 4B model's complete answers were all right, the search
    /// confirmed 9 of them, contradicted 2 (wrongly both times), settled nothing on 6 and cost
    /// about 80 seconds a puzzle (docs/MEASUREMENTS.md).
    fn program_approach(&self, input: &TurnInput<'_>) -> Option<program::Approach> {
        if !input.tools.is_empty() || self.code.python_unavailable().is_some() || experiment("no-program") {
            return None;
        }
        match input.classification.kind {
            TaskKind::Math => Some(program::Approach::Compute),
            TaskKind::Reason if experiment("search") => Some(program::Approach::Search),
            _ => None,
        }
    }

    /// Ask the model for a program that works the problem out, run it in the sandbox, and return
    /// what it printed. A program that fails, prints nothing, or prints a value typed into it
    /// rather than computed is no evidence; one more is asked for before giving up.
    async fn work_out_by_program(&self, engine: &dyn Engine, input: &TurnInput<'_>, approach: program::Approach, events: &Option<UnboundedSender<TurnEvent>>, cancel: &CancellationToken) -> Option<String> {
        let (system, user) = program::writer_prompt(input.parts.user, approach);
        for attempt in 0..program::ATTEMPTS {
            if cancel.is_cancelled() {
                return None;
            }
            if let Some(ev) = events {
                let _ = ev.send(TurnEvent::ToolCall { name: "write_program".into(), arguments: "{}".into() });
            }
            let mut req = ChatRequest::new(vec![ChatMessage::system(system.clone()), ChatMessage::user(user.clone())]);
            req.max_tokens = program::MAX_TOKENS;
            req.sampling = Sampling::PRECISE;
            req.thinking = Thinking::Off;
            req.seed = input.seed.map(|s| s.wrapping_add(attempt as u64));
            let reply = self.chat(engine, req, &None, cancel).await.ok()?;
            let source = code::extract_code(&reply.content, "python");
            let mut retry = true;
            let (printed, result) = if source.trim().is_empty() {
                (None, "no program came back".to_string())
            } else {
                match self.code.python_program(&source).await {
                    Ok(run) if run.ok => match program::printed_answer(&run.stdout) {
                        Some(v) if program::inconclusive(&v) => (None, format!("the program settled nothing ({v})")),
                        Some(v) if program::typed_in(&source, &v, input.parts.user) => (None, format!("the program printed {v}, typed in rather than worked out")),
                        Some(v) => (Some(v.clone()), format!("printed {v}")),
                        None => (None, "the program printed nothing".to_string()),
                    },
                    Ok(run) if run.timed_out => (None, "the program did not finish".to_string()),
                    Ok(run) => (None, format!("the program failed: {}", run.error.lines().last().unwrap_or("error"))),
                    Err(e) => {
                        // Programs cannot run here at all: another would fare no better.
                        retry = false;
                        (None, format!("the program could not be run: {e}"))
                    }
                }
            };
            if let Some(ev) = events {
                let _ = ev.send(TurnEvent::ToolResult { name: "write_program".into(), result });
            }
            if printed.is_some() || !retry {
                return printed;
            }
        }
        None
    }

    /// Run probes against `source` and record the outcome. Firm failures (crashes, hangs,
    /// results that contradict an example the request states, errors on inputs it gives as
    /// valid) fail the check with feedback; disagreements fail it without feedback (the tests
    /// may be the ones at fault), which hands the task on rather than bending the code to a test.
    async fn probe_check(&self, source: &str, probes: &str, context: code::ProbeContext<'_>, checks: &mut Vec<Check>, feedback: &mut Option<String>, penalty: &mut i64) {
        let Ok(run) = self.code.python_probes(source, probes, context).await else { return };
        if !run.loaded() || run.valid() == 0 {
            return;
        }
        let valid = run.valid();
        *penalty = run.firm_failures() as i64 * 4 + run.disagreements() as i64;
        if let Some(first) = run.first_firm() {
            let list = run.results.iter().filter(|o| o.is_firm()).take(4).map(|o| format!("- {}", o.detail)).collect::<Vec<_>>().join("\n");
            let stated = run.results.iter().any(|o| o.is_firm() && matches!(o.status, probe::Status::Mismatch | probe::Status::Raised));
            checks.push(Check::new("examples", false, format!("fails {} of {valid} tests written from the request in a way a correct program would not: {}", run.firm_failures(), first.detail)));
            *feedback = Some(if stated {
                format!("Your code was run on tests written from the request. It fails these, and the request itself states the right behaviour:\n{list}\nFix the cause and reply with the complete corrected code in one fenced block.")
            } else {
                format!("Your code was run on tests written from the request, and it stops with an error that a correct program would not raise:\n{list}\nFix the cause and reply with the complete corrected code in one fenced block.")
            });
        } else if run.disagreements() > 0 {
            let first = run.results.iter().find(|o| matches!(o.status, probe::Status::Mismatch | probe::Status::Raised)).map(|o| o.detail.clone()).unwrap_or_default();
            checks.push(Check::new(
                "examples",
                false,
                format!("disagrees with {} of {valid} tests written from the request by a model, which may themselves be wrong: {first}", run.disagreements()),
            ));
        } else {
            checks.push(Check::new("examples", true, format!("passes all {valid} tests written from the request")));
        }
    }

    /// Max mode, code: write more versions of the program (sampled, not thought through, not
    /// streamed), run every version on the turn's probes, and keep the one the vote ranks
    /// first. Returns the chosen draft, carrying the cost of all versions, and a note for the
    /// route card. The first draft is kept when the others cannot be compared.
    #[allow(clippy::too_many_arguments)]
    async fn vote(&self, engine: &dyn Engine, rung: &Rung, messages: &[ChatMessage], input: &TurnInput<'_>, first: Draft, probes: &str, events: &Option<UnboundedSender<TurnEvent>>, cancel: &CancellationToken) -> (Draft, Option<String>) {
        let total = rung.samples.max(1) as usize;
        let mut drafts = vec![first];
        for k in 1..total {
            if cancel.is_cancelled() {
                break;
            }
            if let Some(ev) = events {
                let _ = ev.send(TurnEvent::ToolCall { name: "write_version".into(), arguments: json!({"version": k + 1, "of": total}).to_string() });
            }
            let mut req = ChatRequest::new(messages.to_vec());
            req.max_tokens = input.max_tokens.unwrap_or(rung.max_tokens);
            req.thinking = Thinking::Off;
            req.sampling = Sampling::VARIED;
            req.seed = Some(input.seed.unwrap_or(0).wrapping_add(7919 * k as u64));
            match self.chat(engine, req, &None, cancel).await {
                Ok(outcome) if outcome.finish != Finish::Cancelled => {
                    let mut d = Draft::default();
                    d.absorb(outcome);
                    drafts.push(d);
                }
                _ => break,
            }
            if let Some(ev) = events {
                let _ = ev.send(TurnEvent::ToolResult { name: "write_version".into(), result: format!("version {} of {total} written", k + 1) });
            }
        }
        if drafts.len() < 2 {
            return (drafts.swap_remove(0), None);
        }
        let mut runs = Vec::with_capacity(drafts.len());
        let original = Self::original_code(input);
        let context = code::ProbeContext { request: input.parts.user, original: original.as_deref() };
        for d in &drafts {
            let source = code::extract_code(&d.content, "python");
            let run = match self.code.python_probes(&source, probes, context).await {
                Ok(run) => run,
                Err(e) => probe::ProbeRun { load: Some(e.to_string()), results: Vec::new() },
            };
            runs.push(run);
        }
        let ranked = probe::select(&runs);
        let top = &ranked[0];
        let chosen = top.index;
        let n = drafts.len();
        let note = format!(
            "Wrote {n} versions and ran each on the tests: version {} passed {} of {} and {}.",
            chosen + 1,
            top.passed,
            runs[chosen].valid(),
            match top.cluster.saturating_sub(1) {
                0 => "no other version passed the same tests".to_string(),
                1 => "one other version passed the same tests".to_string(),
                k => format!("{k} other versions passed the same tests"),
            }
        );
        // Every version's cost belongs to the answer.
        let (tokens, gen_ms, ms): (u32, f64, u64) = drafts.iter().enumerate().filter(|(i, _)| *i != chosen).fold((0, 0.0, 0), |(t, g, m), (_, d)| (t + d.completion_tokens, g + d.gen_ms, m + d.ms));
        let mut winner = drafts.swap_remove(chosen);
        winner.completion_tokens += tokens;
        winner.gen_ms += gen_ms;
        winner.ms += ms;
        if chosen != 0 {
            if let Some(ev) = events {
                let _ = ev.send(TurnEvent::Reset { reason: format!("Version {} of {n} did best on the tests, so it replaces the first.", chosen + 1) });
                let _ = ev.send(TurnEvent::Text { text: winner.content.clone() });
            }
        }
        (winner, Some(note))
    }

    #[allow(clippy::too_many_arguments)]
    async fn generate(&self, engine: &dyn Engine, rung: &Rung, think_budget: u32, messages: &[ChatMessage], input: &TurnInput<'_>, events: &Option<UnboundedSender<TurnEvent>>, cancel: &CancellationToken) -> Result<Draft> {
        let kind = input.classification.kind;
        let answer_cap = input.max_tokens.unwrap_or(rung.max_tokens);
        let mut req = ChatRequest::new(messages.to_vec());
        req.max_tokens = answer_cap + think_budget;
        req.thinking = if think_budget > 0 { Thinking::On { budget_tokens: think_budget } } else { Thinking::Off };
        req.sampling = sampling_for(kind, think_budget > 0);
        req.logprobs = true;
        req.seed = input.seed;
        req.tools = input.tools.clone();
        req.json_schema = input.json_schema.clone();
        if rung.strategy == Strategy::Structured && req.json_schema.is_none() && input.classification.only_json && req.tools.is_empty() {
            // "Only JSON" with no schema: constrain to some JSON value so the reply always parses.
            req.json_schema = Some(json!({"type": ["object", "array"]}));
        }

        let mut draft = Draft::default();
        if rung.strategy != Strategy::Calc {
            draft.absorb(self.chat(engine, req, events, cancel).await?);
            return Ok(draft);
        }

        // Calculator loop: the model writes expressions, exact results come back.
        req.tools.push(calculator_spec());
        for _round in 0..6 {
            let outcome = self.chat(engine, req.clone(), events, cancel).await?;
            let calls = outcome.tool_calls.clone();
            let said = outcome.content.clone();
            let finish = outcome.finish;
            draft.absorb(outcome);
            let ours: Vec<&ToolCall> = calls.iter().filter(|c| c.name == "calculator").collect();
            if finish == Finish::Cancelled || ours.is_empty() || ours.len() != calls.len() {
                // Done, stopped, or the model called one of the caller's tools: hand back.
                break;
            }
            req.messages.push(ChatMessage::assistant_calls(said, calls.clone()));
            for call in &calls {
                let result = run_calculator(&call.arguments);
                if !result.starts_with("error") {
                    let expression = serde_json::from_str::<Value>(&call.arguments)
                        .ok()
                        .and_then(|v| v.get("expression").and_then(|e| e.as_str()).map(str::to_string))
                        .unwrap_or_default();
                    draft.calculations.push((expression, result.clone()));
                }
                if let Some(ev) = events {
                    let _ = ev.send(TurnEvent::ToolCall { name: call.name.clone(), arguments: call.arguments.clone() });
                    let _ = ev.send(TurnEvent::ToolResult { name: call.name.clone(), result: result.clone() });
                }
                req.messages.push(ChatMessage::tool(call.id.clone(), result));
            }
            draft.tool_calls.clear();
        }
        // Calculator calls that were never answered are not part of the reply.
        draft.tool_calls.retain(|c| c.name != "calculator");
        Ok(draft)
    }

    async fn verify(&self, input: &TurnInput<'_>, rung: &Rung, draft: &Draft, probing: Probing<'_>) -> Verdict {
        let kind = input.classification.kind;
        let text = draft.content.as_str();
        let mut checks: Vec<Check> = Vec::new();
        let mut feedback: Option<String> = None;
        let mut penalty: i64 = 0;

        let empty = text.trim().is_empty() && draft.tool_calls.is_empty();
        if empty {
            checks.push(Check::new("complete", false, "the model produced no answer"));
        } else if draft.finish == Some(Finish::Length) {
            checks.push(Check::new("complete", false, "the answer was cut off at the length limit"));
        } else {
            checks.push(Check::new("complete", true, "the answer is complete"));
        }
        if empty {
            return Verdict { checks, feedback, penalty: 0 };
        }

        // Arithmetic the model wrote down is re-computed, whatever the task.
        if !matches!(kind, TaskKind::Code | TaskKind::Debug | TaskKind::Extract | TaskKind::Tools | TaskKind::Create) {
            let a = audit::audit(text);
            if a.checked > 0 {
                checks.push(Check::new("arithmetic", a.clean(), audit::describe(&a)));
                if !a.clean() {
                    feedback = Some(format!("Some of the arithmetic in your answer is wrong: {}. Redo the working with the corrected values and give the complete corrected answer in the same format.", audit::describe(&a)));
                }
            }
        }

        // A number the calculator computed, carried into the answer. One-sided: it says the
        // arithmetic was exact, not that the right calculation was set up, and it never fails.
        if let Some((expression, result)) = draft.calculations.iter().rev().find(|(_, r)| states_number(text, r)) {
            checks.push(Check::new("calculator", true, format!("the answer gives the calculator's exact result {result} for {expression}")));
        }

        // Requirements the request states exactly (counts of words, sentences or bullets, a
        // forbidden letter, a required ending...) are checked mechanically. The checker reads
        // only plainly stated requirements and leaves anything else alone.
        // Worked answers (maths, reasoning) and replies about a conversation have parts, and a
        // stated count usually describes one part; they are left alone.
        if matches!(kind, TaskKind::Instruct | TaskKind::Create | TaskKind::Summarize) && !experiment("no-instructions") {
            let wanted = instruct::constraints(input.parts.user);
            if !wanted.is_empty() {
                let broken = instruct::check(text, &wanted);
                if broken.is_empty() {
                    let n = wanted.len();
                    checks.push(Check::new("instructions", true, format!("meets the {n} stated requirement{}", if n == 1 { "" } else { "s" })));
                } else {
                    let detail = broken.iter().map(|v| v.detail.as_str()).collect::<Vec<_>>().join("; ");
                    checks.push(Check::new("instructions", false, detail));
                    penalty += broken.len() as i64;
                    feedback = feedback.or(Some(instruct::feedback(&broken)));
                }
            }
        }

        match kind {
            TaskKind::Code | TaskKind::Debug if rung.strategy == Strategy::CodeCheck => {
                let blocks = code::extract_blocks(text);
                let tag = blocks.iter().map(|b| b.lang.as_str()).find(|l| !l.is_empty()).map(str::to_string);
                let language = tag.or_else(|| input.classification.language.clone()).unwrap_or_default();
                let is_python = matches!(language.as_str(), "python" | "py" | "python3");
                let is_js = matches!(language.as_str(), "javascript" | "js" | "node" | "mjs");
                if !blocks.is_empty() && is_python && self.code.python_unavailable().is_none() {
                    let source = code::extract_code(text, "python");
                    let hints = code::prompt_hints(input.parts.user);
                    let original = Self::original_code(input);
                    match self.code.python_check(&source, &hints, original.as_deref()).await {
                        Ok(run) if run.passed => {
                            checks.push(Check::new("runs", true, "the code loads and its smoke checks pass in the sandbox"));
                            // Tests and examples the request itself states are the one exact check.
                            let material = code::test_material(input.parts.user, kind == TaskKind::Code);
                            let own_tests = self.code.python_user_tests(&source, &material).await.ok().flatten();
                            if own_tests.is_none() && self.wants_probes(input, rung) {
                                // Written once the code at least runs, by the model that wrote it.
                                if probing.slot.as_ref().is_none_or(|(by, _)| by != &rung.model_id) {
                                    let written = self.write_probes(probing.engine, input, probing.events, probing.cancel).await;
                                    *probing.slot = Some((rung.model_id.clone(), written));
                                }
                                if let Some(probes) = probing.slot.as_ref().and_then(|(_, p)| p.as_deref()) {
                                    let context = code::ProbeContext { request: input.parts.user, original: original.as_deref() };
                                    self.probe_check(&source, probes, context, &mut checks, &mut feedback, &mut penalty).await;
                                }
                            }
                            if let Some(tests) = own_tests {
                                if tests.failures == 0 {
                                    let what = if tests.ran == 1 { "the test given in the request".to_string() } else { format!("all {} tests given in the request", tests.ran) };
                                    checks.push(Check::new("tests", true, format!("passes {what}")));
                                } else {
                                    let first: String = tests.failed.first().map(|f| f.chars().take(200).collect()).unwrap_or_default();
                                    checks.push(Check::new("tests", false, format!("fails {} of {} tests given in the request: {first}", tests.failures, tests.ran)));
                                    let list = tests.failed.iter().take(4).map(|f| format!("- {f}")).collect::<Vec<_>>().join("\n");
                                    feedback = Some(format!("Your code was run against the tests and examples in the request and {} of {} failed:\n{list}\nFix the code so that all of them pass and reply with the complete corrected code in one fenced block.", tests.failures, tests.ran));
                                }
                            }
                        }
                        Ok(run) => {
                            let detail = if run.timed_out { "the code did not finish in the sandbox".to_string() } else { run.output.lines().last().unwrap_or("the code failed in the sandbox").chars().take(240).collect() };
                            checks.push(Check::new("runs", false, detail));
                            feedback = Some(format!("Running your code failed:\n```\n{}\n```\nFix the problem and reply with the complete corrected code in one fenced block.", if run.timed_out { "the code did not finish (possible infinite loop)".to_string() } else { run.output }));
                        }
                        Err(_) => {}
                    }
                } else if !blocks.is_empty() && is_js && self.code.can_check_javascript() {
                    let source = code::extract_code(text, "javascript");
                    if let Ok(run) = self.code.javascript_syntax(&source).await {
                        checks.push(Check::new("syntax", run.passed, if run.passed { "the code parses".to_string() } else { run.output.lines().last().unwrap_or("syntax error").chars().take(240).collect() }));
                        if !run.passed {
                            feedback = Some(format!("Your code has a syntax error:\n```\n{}\n```\nFix it and reply with the complete corrected code in one fenced block.", run.output));
                        }
                    }
                }
            }
            TaskKind::Math | TaskKind::Reason if self.program_approach(input).is_some() => {
                let approach = self.program_approach(input).unwrap_or(program::Approach::Compute);
                // A puzzle's answer is a name, a day, a place or a number; an explanation is not
                // something a search can confirm.
                let stated = program::stated_answer(text).filter(|v| approach == program::Approach::Compute || v.split_whitespace().count() <= 4);
                if let Some(stated) = stated {
                    // Written once per model, by the model that wrote the answer.
                    if probing.slot.as_ref().is_none_or(|(by, _)| by != &rung.model_id) {
                        let printed = self.work_out_by_program(probing.engine, input, approach, probing.events, probing.cancel).await;
                        *probing.slot = Some((rung.model_id.clone(), printed));
                    }
                    if let Some(computed) = probing.slot.as_ref().and_then(|(_, p)| p.as_deref()) {
                        let (agreed, disagreed, ask) = match approach {
                            program::Approach::Compute => (
                                format!("a program written separately also got {computed}"),
                                format!("a program written separately got {computed}, the answer says {stated}"),
                                format!(
                                    "A short program written separately to work this out printed {computed}, but your answer gives {stated}. One of them is wrong. \
                                     Work through the problem again carefully, step by step, checking each fact you use against the question, and give the \
                                     complete answer in the same format. If your answer was right, keep it."
                                ),
                            ),
                            program::Approach::Search => (
                                format!("a program that tried every possibility also found {computed}"),
                                format!("a program that tried every possibility found {computed}, the answer says {stated}"),
                                format!(
                                    "A program that tried every possible arrangement against the stated facts found {computed}, but your answer gives {stated}. \
                                     One of them is wrong. Check your answer against each fact in the question, one at a time, and give the complete answer \
                                     in the same format. If your answer satisfies every fact, keep it."
                                ),
                            ),
                        };
                        match program::agree(&stated, computed) {
                            Some(true) => checks.push(Check::new("program", true, agreed)),
                            Some(false) => {
                                checks.push(Check::new("program", false, disagreed));
                                penalty += 2;
                                // An exact arithmetic error found above is the more useful thing to say.
                                feedback = feedback.or(Some(ask));
                            }
                            None => {}
                        }
                    }
                }
            }
            TaskKind::Extract => {
                let parsed = extract_json(text);
                let first = text.trim().chars().next().unwrap_or(' ');
                let bare = matches!(first, '{' | '[' | '`');
                if parsed.is_none() {
                    checks.push(Check::new("json", false, "the reply does not contain valid JSON"));
                    feedback = Some("Your reply did not contain valid JSON. Reply again with only the corrected JSON.".into());
                } else if input.classification.only_json && !bare {
                    checks.push(Check::new("json", false, "there is extra text around the JSON"));
                    feedback = Some("Reply again with only the JSON: no explanation before or after it.".into());
                } else {
                    checks.push(Check::new("json", true, "the reply is valid JSON"));
                }
            }
            TaskKind::Tools => {
                let known: Vec<&str> = input.tools.iter().map(|t| t.name.as_str()).collect();
                for call in &draft.tool_calls {
                    let args_ok = serde_json::from_str::<Value>(&call.arguments).map(|v| v.is_object()).unwrap_or(false);
                    if !known.contains(&call.name.as_str()) {
                        checks.push(Check::new("tool_call", false, format!("called a tool that does not exist: {}", call.name)));
                        feedback = Some(format!("There is no tool named {}. Use only the tools provided, or answer directly.", call.name));
                    } else if !args_ok {
                        checks.push(Check::new("tool_call", false, format!("the arguments for {} are not a valid JSON object", call.name)));
                        feedback = Some(format!("The arguments you gave for {} were not valid JSON. Call it again with a valid JSON object.", call.name));
                    }
                }
                if !draft.tool_calls.is_empty() && checks.iter().all(|c| c.name != "tool_call") {
                    checks.push(Check::new("tool_call", true, "tool calls are well-formed"));
                }
            }
            _ => {}
        }

        if !input.parts.passages.is_empty() {
            let (cited, invalid) = check_citations(text, input.parts.passages.len());
            if !invalid.is_empty() {
                let list = invalid.iter().map(|n| format!("[{n}]")).collect::<Vec<_>>().join(", ");
                checks.push(Check::new("citations", false, format!("cites sources that were not supplied: {list}")));
            } else if !cited.is_empty() {
                checks.push(Check::new("citations", true, format!("cites {} of the {} supplied sources", cited.len(), input.parts.passages.len())));
            }
        }

        if let (Some(floor), Some(c)) = (input.floors.get(&rung.model_id, kind), draft.confidence) {
            if c.tokens >= 2 && draft.tool_calls.is_empty() {
                let sure = c.mean_logprob >= floor;
                let detail = if sure { format!("the model was confident ({} mean token probability)", percent_of(c.mean_logprob)) } else { format!("the model was unsure of this answer ({} mean token probability)", percent_of(c.mean_logprob)) };
                checks.push(Check::new("confidence", sure, detail));
            }
        }
        Verdict { checks, feedback, penalty }
    }

    /// Walk the plan and return the answer with its route card.
    pub async fn run(&self, input: TurnInput<'_>, events: Option<UnboundedSender<TurnEvent>>, cancel: CancellationToken) -> Result<TurnOutput> {
        let started = Instant::now();
        let emit = |e: TurnEvent| {
            if let Some(tx) = &events {
                let _ = tx.send(e);
            }
        };
        let kind = input.classification.kind;
        let mut card = RouteCard::new(&input.classification, &input.plan);
        card.retrieval = input.retrieval.clone();
        card.sources = input.parts.passages.iter().map(|p| SourceRef { n: p.n, document_id: p.document_id.clone(), document: p.document.clone(), chunk_id: p.chunk_id, cited: false }).collect();
        emit(TurnEvent::Plan { card: Box::new(card.clone()) });

        // The best draft so far: (score, draft, who wrote it, did its checks pass, kind-specific checks ran).
        let mut best: Option<((bool, bool, i64, i64, usize), Draft, Answered, Vec<Check>)> = None;
        let mut last_error: Option<Error> = None;
        let rungs = &input.plan.rungs;
        // Tests written from the request, by the model that wrote them. A stronger model
        // that takes over writes its own.
        let mut probes: Option<(String, Option<String>)> = None;

        'rungs: for (index, rung) in rungs.iter().enumerate() {
            if cancel.is_cancelled() {
                card.stopped = true;
                break;
            }
            let was_loaded = self.models.is_loaded(&rung.model_id).await;
            if !was_loaded {
                emit(TurnEvent::Loading { model_id: rung.model_id.clone(), name: rung.name.clone() });
            }
            let load_started = Instant::now();
            let skipped = |card: &mut RouteCard, note: String| {
                card.stages.push(Stage {
                    model_id: rung.model_id.clone(),
                    name: rung.name.clone(),
                    strategy: rung.strategy_key(),
                    attempt: 0,
                    think_budget: rung.think_budget,
                    load_ms: 0,
                    ms: 0,
                    prompt_tokens: 0,
                    cached_tokens: 0,
                    completion_tokens: 0,
                    gen_tps: 0.0,
                    prompt_tps: 0.0,
                    confidence: None,
                    checks: Vec::new(),
                    outcome: StageOutcome::Skipped,
                    note: Some(note),
                });
            };
            let engine = match self.models.engine(&rung.model_id).await {
                Ok(e) => e,
                Err(e) => {
                    skipped(&mut card, e.to_string());
                    last_error = Some(e);
                    continue;
                }
            };
            let mut load_ms = if was_loaded { 0 } else { load_started.elapsed().as_millis() as u64 };
            let identity = self.models.identity(&rung.model_id);
            let guidance = guidance_for(rung, &input.classification, input.parts.guidance);
            let parts = Parts { guidance: &guidance, ..input.parts.clone() };
            let answer_cap = input.max_tokens.unwrap_or(rung.max_tokens);
            let rendered = context::render(&parts, &identity, engine.context_tokens(), answer_cap + rung.think_budget + 32);
            card.dropped_turns = rendered.dropped_turns;
            let base_messages = rendered.messages;
            let mut messages = base_messages.clone();
            let mut attempt: u8 = 0;
            let mut think_budget = rung.think_budget;
            let mut retried_plain = false;
            let has_next = index + 1 < rungs.len();

            loop {
                emit(TurnEvent::Stage { index, model_id: rung.model_id.clone(), name: rung.name.clone(), strategy: rung.strategy_key(), attempt });
                let draft = match self.generate(engine.as_ref(), rung, think_budget, &messages, &input, &events, &cancel).await {
                    Ok(d) => d,
                    Err(e) => {
                        skipped(&mut card, e.to_string());
                        last_error = Some(e);
                        if has_next {
                            emit(TurnEvent::Reset { reason: format!("{} could not finish; trying {}.", rung.name, rungs[index + 1].name) });
                        }
                        continue 'rungs;
                    }
                };
                let stopped = draft.finish == Some(Finish::Cancelled);
                let mut draft = draft;
                let mut verdict = if stopped { Verdict::default() } else { self.verify(&input, rung, &draft, Probing { engine: engine.as_ref(), slot: &mut probes, events: &events, cancel: &cancel }).await };
                let mut vote_note: Option<String> = None;
                // Max mode, code: once the first draft runs and tests exist, write more
                // versions and keep the one that does best on the tests.
                let runs_ok = verdict.checks.iter().any(|c| c.name == "runs" && c.passed);
                let tests_here = probes.as_ref().filter(|(by, _)| by == &rung.model_id).and_then(|(_, p)| p.clone());
                if !stopped && attempt == 0 && rung.samples > 1 && runs_ok {
                    if let Some(tests) = tests_here {
                        let (chosen, note) = self.vote(engine.as_ref(), rung, &messages, &input, draft, &tests, &events, &cancel).await;
                        draft = chosen;
                        vote_note = note;
                        verdict = self.verify(&input, rung, &draft, Probing { engine: engine.as_ref(), slot: &mut probes, events: &events, cancel: &cancel }).await;
                    }
                }
                for check in &verdict.checks {
                    emit(TurnEvent::Check { check: check.clone() });
                }
                let accepted = verdict.accepted();
                let empty = draft.content.trim().is_empty() && draft.tool_calls.is_empty();

                let outcome = if stopped {
                    StageOutcome::Stopped
                } else if accepted {
                    StageOutcome::Accepted
                } else if (empty && think_budget > 0 && !retried_plain) || (attempt < rung.repairs && verdict.feedback.is_some()) {
                    StageOutcome::Repair
                } else if has_next {
                    StageOutcome::Escalate
                } else {
                    StageOutcome::BestAvailable
                };

                card.prompt_tokens += draft.prompt_tokens.saturating_sub(draft.cached_tokens);
                card.completion_tokens += draft.completion_tokens;
                card.stages.push(Stage {
                    model_id: rung.model_id.clone(),
                    name: rung.name.clone(),
                    strategy: if think_budget > 0 { format!("{}+think", rung.strategy.as_str()) } else { rung.strategy.as_str().to_string() },
                    attempt,
                    think_budget,
                    load_ms: std::mem::take(&mut load_ms),
                    ms: draft.ms,
                    prompt_tokens: draft.prompt_tokens,
                    cached_tokens: draft.cached_tokens,
                    completion_tokens: draft.completion_tokens,
                    gen_tps: draft.gen_tps(),
                    prompt_tps: draft.prompt_tps(),
                    confidence: draft.confidence,
                    checks: verdict.checks.clone(),
                    outcome,
                    note: vote_note,
                });

                // Keep the best draft seen: complete beats cut off, fewer failed checks beat
                // more, and a later (stronger) rung wins ties.
                let failed = verdict.checks.iter().filter(|c| !c.passed).count() as i64;
                let score = (!empty, accepted, -failed, -verdict.penalty, index * 8 + attempt as usize);
                if best.as_ref().is_none_or(|(s, ..)| score >= *s) {
                    let answered = Answered { model_id: rung.model_id.clone(), name: identity.name.clone(), base_model: identity.base_model.clone(), publisher: identity.publisher.clone() };
                    best = Some((score, draft.clone(), answered, verdict.checks.clone()));
                }

                match outcome {
                    StageOutcome::Accepted | StageOutcome::BestAvailable => break 'rungs,
                    StageOutcome::Stopped => {
                        card.stopped = true;
                        break 'rungs;
                    }
                    StageOutcome::Repair => {
                        card.repairs += 1;
                        if empty && think_budget > 0 && !retried_plain {
                            // The whole budget went into reasoning: try again without it.
                            retried_plain = true;
                            think_budget = 0;
                            emit(TurnEvent::Reset { reason: format!("{} used its whole budget thinking; asking again for a direct answer.", rung.name) });
                        } else {
                            attempt += 1;
                            let problem = verdict.checks.iter().find(|c| !c.passed).map(|c| c.detail.clone()).unwrap_or_default();
                            messages = base_messages.clone();
                            messages.push(ChatMessage::assistant(draft.content.clone()));
                            messages.push(ChatMessage::user(verdict.feedback.clone().unwrap_or_default()));
                            emit(TurnEvent::Reset { reason: format!("A check failed ({problem}); {} is correcting its answer.", rung.name) });
                        }
                    }
                    StageOutcome::Escalate => {
                        card.escalations += 1;
                        let problem = verdict.checks.iter().find(|c| !c.passed).map(|c| c.detail.clone()).unwrap_or_default();
                        emit(TurnEvent::Reset { reason: format!("A check failed ({problem}); handing the task to {}.", rungs[index + 1].name) });
                        break;
                    }
                    StageOutcome::Skipped => unreachable!("skipped stages return early"),
                }
            }
        }

        let Some((_, draft, answered, checks)) = best else {
            return Err(last_error.unwrap_or_else(|| if card.stopped { Error::Cancelled } else { Error::other("no model could answer") }));
        };
        let specific = checks.iter().any(|c| c.name != "complete");
        card.verified = if checks.iter().any(|c| !c.passed) {
            Some(false)
        } else if specific {
            Some(true)
        } else {
            None
        };
        if !input.parts.passages.is_empty() {
            let (cited, _) = check_citations(&draft.content, input.parts.passages.len());
            for s in card.sources.iter_mut() {
                s.cited = cited.contains(&s.n);
            }
        }
        card.answered_by = Some(answered);
        card.total_ms = started.elapsed().as_millis() as u64;
        let _ = kind;
        Ok(TurnOutput { content: draft.content, reasoning: draft.reasoning, tool_calls: draft.tool_calls, finish: draft.finish.unwrap_or(Finish::Stop), card })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::context::Passage;
    use crate::engine::scripted::{Scripted, ScriptedEngine};
    use crate::route::{Candidate, ClassifyInput, Competence, Mode, PlanInput, classify, plan};
    use crate::sandbox::Sandbox;
    use std::sync::Mutex;

    struct TestModels {
        engines: HashMap<String, Arc<ScriptedEngine>>,
        fail: Mutex<Vec<String>>,
    }

    #[async_trait]
    impl Models for TestModels {
        async fn engine(&self, model_id: &str) -> Result<Arc<dyn Engine>> {
            if self.fail.lock().unwrap().iter().any(|m| m == model_id) {
                return Err(Error::Memory("not enough memory to load this model".into()));
            }
            Ok(self.engines.get(model_id).cloned().ok_or_else(|| Error::NotFound("no such model".into()))? as Arc<dyn Engine>)
        }
        async fn is_loaded(&self, _model_id: &str) -> bool {
            true
        }
        fn identity(&self, model_id: &str) -> Identity {
            Identity { name: model_id.to_string(), base_model: format!("{model_id}-base"), publisher: "Test Lab".into() }
        }
    }

    fn models(list: Vec<(&str, ScriptedEngine)>) -> Arc<TestModels> {
        Arc::new(TestModels { engines: list.into_iter().map(|(id, e)| (id.to_string(), Arc::new(e))).collect(), fail: Mutex::new(Vec::new()) })
    }

    fn cand(id: &str, rank: f64) -> Candidate {
        Candidate { model_id: id.into(), name: id.into(), rank, fits: true, fit_note: None, loaded: true, gen_tps: 20.0 / rank, prompt_tps: 200.0, load_s: 3.0, tools: true, thinking: true, ctx: 8192, reasoning_floor: 0 }
    }

    struct Setup {
        classification: Classification,
        plan: Plan,
    }

    fn setup(text: &str, mode: Mode, ids: &[(&str, f64)], has_documents: bool, has_tools: bool) -> Setup {
        let classification = classify(&ClassifyInput { text, studio: "chat", has_documents, has_tools, ..Default::default() });
        let cands: Vec<Candidate> = ids.iter().map(|(id, rank)| cand(id, *rank)).collect();
        let competence = Competence::default();
        let plan = plan(&PlanInput { classification: &classification, mode, candidates: &cands, competence: &competence, prompt_tokens: 50, on_battery: false, battery_saver: false, pinned: None, can_run_code: true }).unwrap();
        Setup { classification, plan }
    }

    fn input<'a>(s: &Setup, user: &'a str, passages: &'a [Passage]) -> TurnInput<'a> {
        TurnInput {
            parts: Parts { studio: "chat", kind: s.classification.kind, instructions: "", memory: &[], summary: "", history: &[], user, passages, date: "Wednesday 16 December 2026", guidance: "" },
            classification: s.classification.clone(),
            plan: s.plan.clone(),
            tools: Vec::new(),
            json_schema: None,
            seed: None,
            max_tokens: None,
            retrieval: None,
            floors: Floors::default(),
        }
    }

    fn runner(m: Arc<TestModels>) -> TurnRunner {
        TurnRunner::new(m, CodeRunner::new(Sandbox::detect(&[])))
    }

    async fn collect(r: &TurnRunner, i: TurnInput<'_>) -> (TurnOutput, Vec<TurnEvent>) {
        let (tx, mut rx) = unbounded_channel();
        let out = r.run(i, Some(tx), CancellationToken::new()).await.unwrap();
        let mut events = Vec::new();
        while let Ok(e) = rx.try_recv() {
            events.push(e);
        }
        (out, events)
    }

    #[tokio::test]
    async fn a_plain_answer_is_streamed_and_recorded() {
        let user = "hi there, how are you today?";
        let s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        let m = models(vec![("pebble", ScriptedEngine::new("pebble", |_| Scripted::text("Doing well, thank you.")))]);
        let (out, events) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert_eq!(out.content, "Doing well, thank you.");
        assert_eq!(out.card.verified, None, "conversation has no mechanical check");
        assert_eq!(out.card.stages.len(), 1);
        assert_eq!(out.card.stages[0].outcome, StageOutcome::Accepted);
        assert_eq!(out.card.answered_by.as_ref().unwrap().base_model, "pebble-base");
        assert!(out.card.local);
        assert!(matches!(events.first(), Some(TurnEvent::Plan { .. })));
        let streamed: String = events.iter().filter_map(|e| if let TurnEvent::Text { text } = e { Some(text.as_str()) } else { None }).collect();
        assert_eq!(streamed, "Doing well, thank you.");
        // The system prompt names the model truthfully.
        let reqs = m.engines["pebble"].requests.lock().unwrap();
        assert!(reqs[0].messages[0].content.contains("pebble-base") && reqs[0].messages[0].content.contains("Test Lab"));
        assert!(out.card.summary().contains("conversation → pebble"));
    }

    #[tokio::test]
    async fn wrong_arithmetic_is_repaired_by_the_same_model() {
        let user = "A shop sells pens at 3 for $4. How many dollars do 18 pens cost?";
        let s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        assert_eq!(s.classification.kind, TaskKind::Math);
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| {
                let corrected = req.messages.last().is_some_and(|m| m.content.contains("arithmetic in your answer is wrong"));
                if corrected { Scripted::text("18 / 3 = 6 groups, and 6 * 4 = 24.\nAnswer: 24") } else { Scripted::text("18 / 3 = 6 groups, and 6 * 4 = 26.\nAnswer: 26") }
            }),
        )]);
        let (out, events) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert!(out.content.ends_with("Answer: 24"));
        assert_eq!(out.card.repairs, 1);
        assert_eq!(out.card.verified, Some(true));
        assert_eq!(out.card.stages.iter().map(|s| s.outcome).collect::<Vec<_>>(), [StageOutcome::Repair, StageOutcome::Accepted]);
        assert!(events.iter().any(|e| matches!(e, TurnEvent::Reset { reason } if reason.contains("6 * 4 is 24, not 26"))));
        // The repair request quotes the corrected step (a program may have been asked for first).
        let reqs = m.engines["pebble"].requests.lock().unwrap();
        assert!(reqs.iter().skip(1).any(|r| r.messages.last().unwrap().content.contains("6 * 4 is 24, not 26")));
    }

    #[tokio::test]
    async fn the_calculator_is_called_and_its_result_used() {
        let user = "What is 18.5% of 2,340?";
        let s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        assert_eq!(s.plan.rungs[0].strategy, Strategy::Calc);
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| match req.messages.last() {
                Some(last) if last.role == "tool" => Scripted::text(format!("18.5% of 2,340 is {}.", last.content)),
                _ => Scripted::call("calculator", "{\"expression\": \"18.5% of 2340\"}"),
            }),
        )]);
        let (out, events) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert_eq!(out.content, "18.5% of 2,340 is 432.9.");
        assert!(out.tool_calls.is_empty(), "calculator calls are internal");
        assert!(events.iter().any(|e| matches!(e, TurnEvent::ToolResult { name, result } if name == "calculator" && result == "432.9")));
        let reqs = m.engines["pebble"].requests.lock().unwrap();
        assert!(reqs[0].tools.iter().any(|t| t.name == "calculator"));
        assert!(reqs[0].messages[0].content.contains("calculator tool is available"));
        assert_eq!(run_calculator("{\"expression\": \"2 +\"}").split(':').next(), Some("error"));
        assert!(run_calculator("not json").starts_with("error"));
        // The card says the number came from the calculator.
        let stage = &out.card.stages[0];
        let calc = stage.checks.iter().find(|c| c.name == "calculator").expect("a calculator check");
        assert!(calc.passed);
        assert!(calc.detail.contains("432.9") && calc.detail.contains("18.5% of 2340"), "{}", calc.detail);
    }

    #[tokio::test]
    async fn no_calculator_check_when_the_answer_drops_the_result() {
        let user = "What is 18.5% of 2,340?";
        let s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| match req.messages.last() {
                Some(last) if last.role == "tool" => Scripted::text("It is roughly four hundred."),
                _ => Scripted::call("calculator", "{\"expression\": \"18.5% of 2340\"}"),
            }),
        )]);
        let (out, _) = collect(&runner(m), input(&s, user, &[])).await;
        assert!(out.card.stages[0].checks.iter().all(|c| c.name != "calculator"));
    }

    #[test]
    fn a_stated_number_matches_the_calculators_result() {
        assert!(states_number("The total is 1,560.", "1560"));
        assert!(states_number("It is 156.", "156"));
        assert!(states_number("It is 156.00 exactly.", "156"));
        assert!(states_number("About 33.33 each.", "33.333333333333336"));
        assert!(states_number("The change is -4 degrees.", "-4"));
        assert!(!states_number("About 33 each.", "33.333333333333336"), "a bare integer is not a rounding of a fraction");
        assert!(!states_number("It is 158.", "156"));
        assert!(!states_number("It is 1156.", "156"));
        assert!(!states_number("No numbers here.", "156"));
    }

    #[tokio::test]
    async fn failing_code_is_repaired_then_escalated() {
        let r0 = runner(models(vec![]));
        if let Some(why) = r0.code_runner().python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        let user = "Write a Python function `double(x)` that returns twice its argument.";
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0), ("cobble", 4.0)], false, false);
        assert_eq!(s.classification.kind, TaskKind::Code);
        // Force the two-rung chain regardless of how the planner would price it.
        let all: Vec<Rung> = ["pebble", "cobble"].iter().map(|id| Rung { model_id: id.to_string(), name: id.to_string(), strategy: Strategy::CodeCheck, think_budget: 0, repairs: 1, max_tokens: 512, p: 0.5, evidence: 0, seconds: 10.0, samples: 1 }).collect();
        s.plan.rungs = all;
        let m = models(vec![
            ("pebble", ScriptedEngine::new("pebble", |_| Scripted::text("```python\ndef double(x)\n    return x * 2\n```"))),
            ("cobble", ScriptedEngine::new("cobble", |_| Scripted::text("```python\ndef double(x):\n    return x * 2\n```"))),
        ]);
        let (out, events) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert!(out.content.contains("def double(x):"));
        assert_eq!(out.card.answered_by.as_ref().unwrap().model_id, "cobble");
        assert_eq!((out.card.repairs, out.card.escalations), (1, 1));
        assert_eq!(out.card.verified, Some(true));
        assert_eq!(out.card.stages.iter().map(|s| s.outcome).collect::<Vec<_>>(), [StageOutcome::Repair, StageOutcome::Escalate, StageOutcome::Accepted]);
        assert!(out.card.stages[0].checks.iter().any(|c| c.name == "runs" && !c.passed && c.detail.contains("SyntaxError")));
        // The repair request quoted the interpreter's error back to the model.
        let reqs = m.engines["pebble"].requests.lock().unwrap();
        assert!(reqs[1].messages.last().unwrap().content.contains("SyntaxError"));
        assert!(events.iter().any(|e| matches!(e, TurnEvent::Reset { reason } if reason.contains("handing the task to cobble"))));
    }

    #[tokio::test]
    async fn tests_written_from_the_request_catch_a_crash_and_drive_the_repair() {
        let r0 = runner(models(vec![]));
        if r0.code_runner().python_unavailable().is_some() {
            return;
        }
        let user = "Write a Python function `seconds(s)` that turns durations such as \"1h30m\" or \"45s\" into a number of seconds. Raise ValueError for an empty string.";
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        assert_eq!(s.classification.kind, TaskKind::Code);
        s.plan.rungs = vec![Rung { model_id: "pebble".into(), name: "pebble".into(), strategy: Strategy::CodeCheck, think_budget: 0, repairs: 1, max_tokens: 512, p: 0.5, evidence: 0, seconds: 10.0, samples: 1 }];
        const BODY: &str = "def seconds(s):\n    m = re.fullmatch(r'(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?', s)\n    if not s or not m:\n        raise ValueError(s)\n    h, mi, se = (int(g or 0) for g in m.groups())\n    return h * 3600 + mi * 60 + se\n";
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| {
                if req.messages[0].content.contains("You write tests") {
                    return Scripted::text("```python\nassert seconds('1h30m') == 5400\nassert seconds('45s') == 45\nassert raises(ValueError, seconds, '')\n```");
                }
                if req.messages.last().is_some_and(|m| m.content.contains("tests written from the request")) {
                    return Scripted::text(format!("```python\nimport re\n{BODY}```"));
                }
                // The first draft forgot `import re`: it loads, then fails on every call.
                Scripted::text(format!("```python\n{BODY}```"))
            }),
        )]);
        let (out, events) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert!(out.content.contains("import re"), "{}", out.content);
        assert_eq!(out.card.stages.iter().map(|s| s.outcome).collect::<Vec<_>>(), [StageOutcome::Repair, StageOutcome::Accepted]);
        let first = &out.card.stages[0].checks;
        assert!(first.iter().any(|c| c.name == "runs" && c.passed), "{first:?}");
        let examples = first.iter().find(|c| c.name == "examples").expect("a probe check");
        assert!(!examples.passed && examples.detail.contains("NameError"), "{examples:?}");
        let last = out.card.stages[1].checks.iter().find(|c| c.name == "examples").expect("a probe check on the repair");
        assert!(last.passed && last.detail.contains("all 3 tests"), "{last:?}");
        assert_eq!(out.card.verified, Some(true));
        // The tests were written once, from the request alone, and the repair quoted the crash.
        let reqs = m.engines["pebble"].requests.lock().unwrap();
        let writers: Vec<_> = reqs.iter().filter(|r| r.messages[0].content.contains("You write tests")).collect();
        assert_eq!(writers.len(), 1);
        assert!(writers[0].messages[1].content.contains("<request>") && !writers[0].messages[1].content.contains("def seconds"));
        assert!(reqs.last().unwrap().messages.last().unwrap().content.contains("NameError"));
        assert!(events.iter().any(|e| matches!(e, TurnEvent::ToolResult { name, result } if name == "write_tests" && result == "3 tests")));
    }

    #[tokio::test]
    async fn a_program_that_works_the_problem_out_catches_a_slip_and_confirms_the_repair() {
        let r0 = runner(models(vec![]));
        if r0.code_runner().python_unavailable().is_some() {
            return;
        }
        let user = "A tank holds 300 litres. A pump adds 25 litres a minute while a leak drains 5 litres a minute. How many minutes until the empty tank is full?";
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        assert_eq!(s.classification.kind, TaskKind::Math);
        s.plan.rungs = vec![Rung { model_id: "pebble".into(), name: "pebble".into(), strategy: Strategy::Direct, think_budget: 0, repairs: 1, max_tokens: 512, p: 0.5, evidence: 0, seconds: 10.0, samples: 1 }];
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| {
                if req.messages[0].content.contains("short Python programs") {
                    return Scripted::text("```python\nlevel, minutes = 0, 0\nwhile level < 300:\n    level += 25 - 5\n    minutes += 1\nprint(minutes)\n```");
                }
                if req.messages.last().is_some_and(|m| m.content.contains("written separately")) {
                    return Scripted::text("The tank gains 25 - 5 = 20 litres a minute, so it takes 300 / 20 = 15 minutes.\n\nAnswer: 15");
                }
                // The first draft forgets the leak.
                Scripted::text("The pump adds 25 litres a minute, so 300 / 25 = 12 minutes.\n\nAnswer: 12")
            }),
        )]);
        let (out, events) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert!(out.content.contains("Answer: 15"), "{}", out.content);
        assert_eq!(out.card.stages.iter().map(|s| s.outcome).collect::<Vec<_>>(), [StageOutcome::Repair, StageOutcome::Accepted]);
        let first = out.card.stages[0].checks.iter().find(|c| c.name == "program").expect("a program check");
        assert!(!first.passed && first.detail.contains("got 15") && first.detail.contains("says 12"), "{first:?}");
        let last = out.card.stages[1].checks.iter().find(|c| c.name == "program").expect("a program check on the repair");
        assert!(last.passed, "{last:?}");
        // One program, written from the problem alone, and the repair was told what it printed.
        let reqs = m.engines["pebble"].requests.lock().unwrap();
        assert_eq!(reqs.iter().filter(|r| r.messages[0].content.contains("short Python programs")).count(), 1);
        assert!(events.iter().any(|e| matches!(e, TurnEvent::ToolResult { name, result } if name == "write_program" && result == "printed 15")));
    }

    #[tokio::test]
    async fn a_broken_stated_requirement_is_sent_back_with_what_was_wrong() {
        let user = "Why do leaves change colour in autumn? Answer in exactly two sentences and do not use the letter q anywhere.";
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        assert_eq!(s.classification.kind, TaskKind::Instruct);
        s.plan.rungs = vec![Rung { model_id: "pebble".into(), name: "pebble".into(), strategy: Strategy::Direct, think_budget: 0, repairs: 1, max_tokens: 512, p: 0.5, evidence: 0, seconds: 10.0, samples: 1 }];
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| {
                if req.messages.len() > 2 {
                    return Scripted::text("Shorter days make trees stop producing green chlorophyll. As it fades, yellow and orange pigments show through and red ones form.");
                }
                // Three sentences, and a q.
                Scripted::text("Leaves change colour because of chlorophyll. In autumn it breaks down quickly. Other pigments then show.")
            }),
        )]);
        let (out, _) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert_eq!(out.card.stages.iter().map(|s| s.outcome).collect::<Vec<_>>(), [StageOutcome::Repair, StageOutcome::Accepted]);
        let first = out.card.stages[0].checks.iter().find(|c| c.name == "instructions").expect("an instructions check");
        assert!(!first.passed && first.detail.contains("3 sentences") && first.detail.contains('q'), "{first:?}");
        assert!(out.card.stages[1].checks.iter().any(|c| c.name == "instructions" && c.passed));
        // The repair request says what was broken.
        let reqs = m.engines["pebble"].requests.lock().unwrap();
        let repair = reqs.last().unwrap().messages.last().unwrap().content.clone();
        assert!(repair.contains("sentences"), "{repair}");
    }

    #[tokio::test]
    async fn a_failing_program_is_no_evidence_either_way() {
        let r0 = runner(models(vec![]));
        if r0.code_runner().python_unavailable().is_some() {
            return;
        }
        let user = "What is 17% of 2,340?";
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        s.plan.rungs = vec![Rung { model_id: "pebble".into(), name: "pebble".into(), strategy: Strategy::Direct, think_budget: 0, repairs: 1, max_tokens: 512, p: 0.5, evidence: 0, seconds: 10.0, samples: 1 }];
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| {
                if req.messages[0].content.contains("short Python programs") {
                    return Scripted::text("```python\nprint(undefined_name)\n```");
                }
                Scripted::text("17% of 2,340 is 0.17 × 2,340 = 397.8.\n\nAnswer: 397.8")
            }),
        )]);
        let (out, events) = collect(&runner(m), input(&s, user, &[])).await;
        assert_eq!(out.card.stages.len(), 1);
        assert!(out.card.stages[0].checks.iter().all(|c| c.name != "program"));
        assert!(events.iter().any(|e| matches!(e, TurnEvent::ToolResult { name, result } if name == "write_program" && result.contains("NameError"))));
    }

    #[tokio::test]
    async fn a_disagreement_with_written_tests_hands_on_without_bending_the_code() {
        let r0 = runner(models(vec![]));
        if r0.code_runner().python_unavailable().is_some() {
            return;
        }
        let user = "Write a Python function `double(x)` that returns twice its argument.";
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0), ("cobble", 4.0)], false, false);
        s.plan.rungs = ["pebble", "cobble"].iter().map(|id| Rung { model_id: id.to_string(), name: id.to_string(), strategy: Strategy::CodeCheck, think_budget: 0, repairs: 1, max_tokens: 512, p: 0.5, evidence: 0, seconds: 10.0, samples: 1 }).collect();
        let code = |req: &ChatRequest, tests: &'static str| {
            if req.messages[0].content.contains("You write tests") { Scripted::text(tests) } else { Scripted::text("```python\ndef double(x):\n    return x * 2\n```") }
        };
        // Pebble's tests are wrong; cobble's are right.
        let m = models(vec![
            ("pebble", ScriptedEngine::new("pebble", move |req| code(req, "```python\nassert double(2) == 4\nassert double(3) == 7\n```"))),
            ("cobble", ScriptedEngine::new("cobble", move |req| code(req, "```python\nassert double(2) == 4\nassert double(3) == 6\n```"))),
        ]);
        let (out, _) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert_eq!(out.card.stages.iter().map(|s| s.outcome).collect::<Vec<_>>(), [StageOutcome::Escalate, StageOutcome::Accepted], "no repair on a disagreement");
        let soft = out.card.stages[0].checks.iter().find(|c| c.name == "examples").unwrap();
        assert!(!soft.passed && soft.detail.contains("may themselves be wrong"), "{soft:?}");
        assert_eq!(out.card.answered_by.as_ref().unwrap().model_id, "cobble");
        assert_eq!(out.card.verified, Some(true));
    }

    #[tokio::test]
    async fn max_mode_writes_versions_and_keeps_the_one_that_does_best() {
        let r0 = runner(models(vec![]));
        if r0.code_runner().python_unavailable().is_some() {
            return;
        }
        let user = "Write a Python function `double(x)` that returns twice its argument.";
        let mut s = setup(user, Mode::Max, &[("pebble", 2.0)], false, false);
        s.plan.rungs = vec![Rung { model_id: "pebble".into(), name: "pebble".into(), strategy: Strategy::CodeCheck, think_budget: 0, repairs: 0, max_tokens: 512, p: 0.5, evidence: 0, seconds: 10.0, samples: 3 }];
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| {
                if req.messages[0].content.contains("You write tests") {
                    return Scripted::text("```python\nassert double(2) == 4\nassert double(5) == 10\nassert double(0) == 0\n```");
                }
                if req.sampling.temperature > 0.5 {
                    return Scripted::text("```python\ndef double(x):\n    return x + x\n```");
                }
                // The greedy draft runs, and is wrong.
                Scripted::text("```python\ndef double(x):\n    return x * 3\n```")
            }),
        )]);
        let (out, events) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert!(out.content.contains("x + x"), "{}", out.content);
        let stage = &out.card.stages[0];
        assert_eq!(stage.outcome, StageOutcome::Accepted);
        let note = stage.note.as_deref().unwrap_or("");
        assert!(note.contains("Wrote 3 versions") && note.contains("passed 3 of 3") && note.contains("one other version"), "{note}");
        assert!(stage.checks.iter().any(|c| c.name == "examples" && c.passed), "{:?}", stage.checks);
        assert!(events.iter().any(|e| matches!(e, TurnEvent::Reset { reason } if reason.contains("replaces the first"))));
        assert!(events.iter().any(|e| matches!(e, TurnEvent::Text { text } if text.contains("x + x"))));
        // One draft, one set of tests, two more versions; the versions were not streamed.
        let reqs = m.engines["pebble"].requests.lock().unwrap();
        assert_eq!(reqs.len(), 4);
        assert_eq!(reqs.iter().filter(|r| r.sampling.temperature > 0.5).map(|r| r.seed).collect::<std::collections::HashSet<_>>().len(), 2, "each version has its own seed");
    }

    #[tokio::test]
    async fn an_unverified_answer_is_returned_with_a_warning() {
        let r0 = runner(models(vec![]));
        if r0.code_runner().python_unavailable().is_some() {
            return;
        }
        let user = "Write a Python function `double(x)` that returns twice its argument.";
        let s = setup(user, Mode::Speed, &[("pebble", 2.0)], false, false);
        let m = models(vec![("pebble", ScriptedEngine::new("pebble", |_| Scripted::text("```python\ndef twice(x):\n    return x * 2\n```")))]);
        let (out, _) = collect(&runner(m), input(&s, user, &[])).await;
        assert_eq!(out.card.verified, Some(false));
        assert_eq!(out.card.stages.last().unwrap().outcome, StageOutcome::BestAvailable);
        assert!(out.card.stages[0].checks.iter().any(|c| c.detail.contains("does not define double")));
        assert!(out.content.contains("def twice"), "the answer is still returned");
    }

    #[tokio::test]
    async fn json_is_validated_and_sources_are_checked() {
        let user = "Extract the name and date from this note and return only JSON: Met Dana on 3 May.";
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        s.plan.rungs[0].repairs = 1;
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| if req.messages.len() > 2 { Scripted::text("{\"name\": \"Dana\", \"date\": \"3 May\"}").confident(-0.01) } else { Scripted::text("Sure! The name is Dana.").confident(-0.01) }),
        )]);
        let (out, _) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert_eq!(out.content, "{\"name\": \"Dana\", \"date\": \"3 May\"}");
        assert_eq!((out.card.repairs, out.card.verified), (1, Some(true)));
        assert!(m.engines["pebble"].requests.lock().unwrap()[0].json_schema.is_some(), "only-JSON requests are grammar-constrained");

        // Grounded: an invented citation and low confidence both send the task onward.
        let user = "Which depot handled the most parcels in August?";
        let passages = vec![Passage { n: 1, document_id: "d".into(), document: "q3.md".into(), chunk_id: 1, text: "Aldermere handled 41,200 parcels in August.".into(), score: 1.0 }];
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0), ("cobble", 4.0)], true, false);
        assert_eq!(s.classification.kind, TaskKind::Grounded);
        s.plan.rungs = ["pebble", "cobble"].iter().map(|id| Rung { model_id: id.to_string(), name: id.to_string(), strategy: Strategy::Grounded, think_budget: 0, repairs: 0, max_tokens: 256, p: 0.5, evidence: 0, seconds: 5.0, samples: 1 }).collect();
        let m = models(vec![
            ("pebble", ScriptedEngine::new("pebble", |_| Scripted::text("Tresco handled the most [3].").confident(-0.9))),
            ("cobble", ScriptedEngine::new("cobble", |_| Scripted::text("Aldermere, with 41,200 parcels [1].").confident(-0.05))),
        ]);
        let (out, _) = collect(&runner(m.clone()), input(&s, user, &passages)).await;
        assert_eq!(out.card.answered_by.as_ref().unwrap().model_id, "cobble");
        assert_eq!(out.card.escalations, 1);
        let first = &out.card.stages[0].checks;
        assert!(first.iter().any(|c| c.name == "citations" && !c.passed && c.detail.contains("[3]")));
        assert!(first.iter().any(|c| c.name == "confidence" && !c.passed));
        assert_eq!(out.card.sources, vec![SourceRef { n: 1, document_id: "d".into(), document: "q3.md".into(), chunk_id: 1, cited: true }]);
        assert!(m.engines["cobble"].requests.lock().unwrap()[0].messages.last().unwrap().content.starts_with("Sources:\n[1] q3.md"));
    }

    #[tokio::test]
    async fn a_model_that_cannot_load_is_skipped_and_failures_surface() {
        let user = "Explain why the sky is blue, step by step, and which of the colours scatters most; assume a clear day.";
        let mut s = setup(user, Mode::Balanced, &[("pebble", 2.0), ("cobble", 4.0)], false, false);
        s.plan.rungs = ["cobble", "pebble"].iter().map(|id| Rung { model_id: id.to_string(), name: id.to_string(), strategy: Strategy::Direct, think_budget: 0, repairs: 0, max_tokens: 256, p: 0.5, evidence: 0, seconds: 5.0, samples: 1 }).collect();
        let m = models(vec![("pebble", ScriptedEngine::new("pebble", |_| Scripted::text("Blue light scatters most."))), ("cobble", ScriptedEngine::new("cobble", |_| Scripted::text("unused")))]);
        m.fail.lock().unwrap().push("cobble".into());
        let (out, _) = collect(&runner(m.clone()), input(&s, user, &[])).await;
        assert_eq!(out.content, "Blue light scatters most.");
        assert_eq!(out.card.stages[0].outcome, StageOutcome::Skipped);
        assert!(out.card.stages[0].note.as_deref().unwrap().contains("memory"));
        // When nothing can run, the error reaches the caller.
        m.fail.lock().unwrap().push("pebble".into());
        let err = runner(m).run(input(&s, user, &[]), None, CancellationToken::new()).await.unwrap_err();
        assert!(matches!(err, Error::Memory(_)));
    }

    #[tokio::test]
    async fn thinking_that_eats_the_budget_gets_one_plain_retry() {
        let user = "Ann is taller than Ben. Ben is taller than Cy. Dee is shorter than Cy. Who is the shortest, and who is exactly one place above them?";
        let s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        assert!(s.plan.rungs[0].think_budget > 0);
        let m = models(vec![(
            "pebble",
            ScriptedEngine::new("pebble", |req| if matches!(req.thinking, Thinking::On { .. }) { Scripted { reasoning: "thinking at length".into(), ..Default::default() } } else { Scripted::text("Dee is the shortest; Cy is one place above.") }),
        )]);
        let (out, events) = collect(&runner(m), input(&s, user, &[])).await;
        assert_eq!(out.content, "Dee is the shortest; Cy is one place above.");
        assert_eq!(out.card.stages.len(), 2);
        assert_eq!(out.card.stages[1].think_budget, 0);
        assert!(events.iter().any(|e| matches!(e, TurnEvent::Reset { reason } if reason.contains("whole budget thinking"))));
    }

    #[tokio::test]
    async fn stopping_keeps_what_was_written() {
        let user = "Tell me about your day so far, friend.";
        let s = setup(user, Mode::Balanced, &[("pebble", 2.0)], false, false);
        let mut engine = ScriptedEngine::new("pebble", |_| Scripted::text("one two three four five six seven eight nine ten eleven twelve"));
        engine.delay_per_chunk = std::time::Duration::from_millis(30);
        let m = models(vec![("pebble", engine)]);
        let cancel = CancellationToken::new();
        let c2 = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            c2.cancel();
        });
        let out = runner(m).run(input(&s, user, &[]), None, cancel).await.unwrap();
        assert!(out.card.stopped);
        assert_eq!(out.finish, Finish::Cancelled);
        assert!(!out.content.is_empty() && out.content.len() < 60, "partial text is kept: {:?}", out.content);
        assert_eq!(out.card.stages[0].outcome, StageOutcome::Stopped);
    }
}
