//! On-device calibration. A fixed set of tasks with known answers is run on one installed
//! model through the same pipeline as real requests (classify, plan, generate, check, repair).
//! Two things are recorded, and the planner reads both:
//!
//! * how often the model's final answer was right, per kind of task;
//! * how often the checks told right from wrong: of the wrong answers, how many were caught,
//!   and of the right ones, how many were rejected.
//!
//! The run also decides whether the confidence check stays on for the model: its default
//! floors were measured on one family of models, and another family can be sure of right
//! answers in a different way (see `fit_floor`).
//!
//! The tasks are separate from the Trail evaluation, so published scores are not measured on
//! what the planner learned from. See `eval/build_calibration.py`.

use super::complete::CompletionRequest;
use super::{App, AppEvent};
use crate::assay::grade::{self, Call, Response};
use crate::catalog::Role;
use crate::engine::{ChatMessage, ToolSpec};
use crate::error::{Error, Result};
use crate::route::card::StageOutcome;
use crate::route::plan::{CHECK_RIGHT, CHECK_TESTS_RIGHT, CHECK_TESTS_WRONG, CHECK_WRONG};
use crate::route::{self, ClassifyInput, Mode, TaskKind};
use crate::store::CalibrationRow;
use crate::turn::{FLOORS_SETTING, Floors};
use crate::util::now_ms;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, OnceLock};
use std::time::Instant;
use tokio_util::sync::CancellationToken;

const SET: &str = include_str!("../../assets/calibration.json");

#[derive(Debug, Clone, Deserialize)]
pub struct Task {
    pub id: String,
    /// The kind of request this task stands for; results are filed under the kind the
    /// classifier gives it, and a test keeps the two equal.
    pub kind: String,
    pub messages: Vec<TaskMessage>,
    pub grader: Value,
    #[serde(default)]
    pub tools: Vec<Value>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TaskMessage {
    pub role: String,
    pub content: String,
}

#[derive(Deserialize)]
struct TaskFile {
    tasks: Vec<Task>,
}

/// The built-in calibration tasks.
pub fn tasks() -> &'static [Task] {
    static TASKS: OnceLock<Vec<Task>> = OnceLock::new();
    TASKS.get_or_init(|| serde_json::from_str::<TaskFile>(SET).map(|f| f.tasks).unwrap_or_default())
}

impl Task {
    fn tool_specs(&self) -> Vec<ToolSpec> {
        self.tools
            .iter()
            .filter_map(|t| {
                let f = t.get("function")?;
                Some(ToolSpec { name: f.get("name")?.as_str()?.to_string(), description: f.get("description").and_then(|d| d.as_str()).unwrap_or("").to_string(), parameters: f.get("parameters").cloned().unwrap_or(Value::Null) })
            })
            .collect()
    }

    /// Does the planner see this task as a coding request that carries its own tests?
    fn has_tests(&self) -> bool {
        let text = self.messages.iter().rev().find(|m| m.role == "user").map(|m| m.content.as_str()).unwrap_or("");
        route::classify(&ClassifyInput { text, has_documents: false, has_tools: !self.tools.is_empty(), has_schema: false, studio: "chat", previous: None, earlier: "" }).has_tests
    }

    fn chat_messages(&self) -> Vec<ChatMessage> {
        self.messages
            .iter()
            .map(|m| match m.role.as_str() {
                "system" => ChatMessage::system(m.content.clone()),
                "assistant" => ChatMessage::assistant(m.content.clone()),
                _ => ChatMessage::user(m.content.clone()),
            })
            .collect()
    }
}

/// What one task showed.
#[derive(Debug, Clone, Serialize)]
pub struct TaskResult {
    pub task_id: String,
    /// The kind the classifier filed the task under.
    pub kind: TaskKind,
    pub strategy: String,
    /// The final answer was right.
    pub right: bool,
    /// The answer passed its checks (so it would have been shown without escalating).
    pub accepted: bool,
    /// The request stated tests of its own, so the check was running them.
    pub has_tests: bool,
    pub ms: u64,
    pub info: String,
    /// Mean token log-probability of the final answer, where the confidence check judges one.
    pub confidence: Option<f64>,
    /// The checks the final answer failed.
    pub failed: Vec<String>,
    /// What those checks said, for reading the report.
    pub failed_detail: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct KindReport {
    pub kind: String,
    pub n: u32,
    pub right: u32,
    /// Wrong answers the checks caught.
    pub caught: u32,
    /// Right answers the checks rejected.
    pub false_alarms: u32,
    /// The confidence floor now in force for this model and kind; none when the kind has no
    /// confidence check or this model's calibration switched it off.
    pub floor: Option<f64>,
    /// The kind has a default floor, but this model's calibration switched the check off.
    pub confidence_off: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CalibrationReport {
    pub model_id: String,
    pub total: u32,
    pub done: u32,
    pub right: u32,
    /// Tasks that could not be graded on this device (for example, no sandbox to run code in).
    pub skipped: u32,
    pub by_kind: Vec<KindReport>,
    pub seconds: f64,
    pub stopped: bool,
    pub results: Vec<TaskResult>,
}

/// Turn task results into the rows the planner reads.
pub(crate) fn rows_from(model_id: &str, results: &[TaskResult], at: i64) -> Vec<CalibrationRow> {
    // (kind, strategy) -> (n, passed, total ms)
    let mut table: BTreeMap<(String, String), (i64, i64, f64)> = BTreeMap::new();
    for r in results {
        let kind = r.kind.as_str().to_string();
        let graded = table.entry((kind.clone(), r.strategy.clone())).or_default();
        graded.0 += 1;
        graded.1 += i64::from(r.right);
        graded.2 += r.ms as f64;
        // Checks are judged on what they did with this answer: caught it, or let it through.
        let key = match (r.has_tests, r.right) {
            (false, true) => CHECK_RIGHT,
            (false, false) => CHECK_WRONG,
            (true, true) => CHECK_TESTS_RIGHT,
            (true, false) => CHECK_TESTS_WRONG,
        };
        let hit = !r.accepted;
        let check = table.entry((kind, key.to_string())).or_default();
        check.0 += 1;
        check.1 += i64::from(hit);
    }
    table
        .into_iter()
        .map(|((kind, strategy), (n, passed, ms))| CalibrationRow { model_id: model_id.to_string(), kind, strategy, n, passed, mean_ms: if n > 0 { ms / n as f64 } else { 0.0 }, measured_at: at })
        .collect()
}

/// What one model's calibration answers say about the confidence check for one kind.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct FloorFit {
    /// The default floor, or none when the check is switched off for this model.
    pub floor: Option<f64>,
    /// Wrong answers the default floor caught, and right answers it rejected.
    pub caught: u32,
    pub false_alarms: u32,
}

/// The default floor stays unless, on this model's own answers, it rejected more right answers
/// than it caught wrong ones; then the check is switched off for the model. Only those two are
/// chosen between: six or so tasks per kind are too few to fit a new value.
pub(crate) fn fit_floor(kind: TaskKind, results: &[TaskResult]) -> Option<FloorFit> {
    let default = Floors::default_for(kind)?;
    let (mut caught, mut false_alarms) = (0u32, 0u32);
    for r in results.iter().filter(|r| r.kind == kind) {
        if r.confidence.is_some_and(|c| c < default) {
            if r.right {
                false_alarms += 1;
            } else {
                caught += 1;
            }
        }
    }
    Some(FloorFit { floor: if false_alarms > caught { None } else { Some(default) }, caught, false_alarms })
}

/// Fit the floors for the kinds in `results`, record them in `floors`, and re-judge each answer
/// as the checks now in force would. The confidence check asks for no correction, so turning
/// it off or on changes only whether an answer counts as accepted.
pub(crate) fn apply_floors(model_id: &str, results: &mut [TaskResult], floors: &mut HashMap<String, Option<f64>>) {
    let mut kinds: Vec<TaskKind> = Vec::new();
    for r in results.iter() {
        if !kinds.contains(&r.kind) {
            kinds.push(r.kind);
        }
    }
    for kind in kinds {
        let key = Floors::key(model_id, kind);
        match fit_floor(kind, results) {
            Some(FloorFit { floor: None, .. }) => {
                floors.insert(key, None);
            }
            _ => {
                floors.remove(&key);
            }
        }
    }
    let in_force = Floors(floors.clone());
    for r in results.iter_mut() {
        let sure = match (in_force.get(model_id, r.kind), r.confidence) {
            (Some(floor), Some(c)) => c >= floor,
            _ => true,
        };
        r.accepted = sure && r.failed.iter().all(|name| name == "confidence");
    }
}

fn report_of(model_id: &str, total: u32, skipped: u32, results: Vec<TaskResult>, seconds: f64, stopped: bool, floors: &Floors) -> CalibrationReport {
    let mut kinds: BTreeMap<String, KindReport> = BTreeMap::new();
    for r in &results {
        let k = kinds.entry(r.kind.as_str().to_string()).or_insert_with(|| {
            let floor = floors.get(model_id, r.kind);
            KindReport { kind: r.kind.as_str().to_string(), floor, confidence_off: floor.is_none() && Floors::default_for(r.kind).is_some(), ..Default::default() }
        });
        k.n += 1;
        k.right += u32::from(r.right);
        k.caught += u32::from(!r.right && !r.accepted);
        k.false_alarms += u32::from(r.right && !r.accepted);
    }
    CalibrationReport { model_id: model_id.to_string(), total, done: results.len() as u32, right: results.iter().filter(|r| r.right).count() as u32, skipped, by_kind: kinds.into_values().collect(), seconds, stopped, results }
}

impl App {
    /// Measure one installed chat model on the calibration tasks and store what was learned.
    /// Progress is announced as `calibration` events. Stopping keeps what was measured so far.
    /// With `kinds`, only tasks of those kinds are run and only their results are replaced.
    pub async fn calibrate(&self, model_id: &str, kinds: &[TaskKind], cancel: CancellationToken) -> Result<CalibrationReport> {
        let (facts, installed) = self.hub.facts(model_id)?;
        if installed.is_none() {
            return Err(Error::NotFound(format!("The model \"{model_id}\" is not installed.")));
        }
        if facts.role != Role::Chat {
            return Err(Error::Invalid("Only chat models are calibrated.".into()));
        }
        let set: Vec<&Task> = tasks().iter().filter(|t| kinds.is_empty() || TaskKind::parse(&t.kind).is_some_and(|k| kinds.contains(&k))).collect();
        if set.is_empty() {
            return Err(Error::Invalid("There are no calibration tasks of that kind.".into()));
        }
        let total = set.len() as u32;
        let started = Instant::now();
        let progress = |done: u32, state: &str, message: String| {
            self.emit(AppEvent::Calibration { model_id: model_id.to_string(), done, total, state: state.to_string(), message: Some(message) });
        };
        let mut results: Vec<TaskResult> = Vec::new();
        let mut skipped = 0u32;
        let mut stopped = false;
        let mut failure: Option<Error> = None;

        for (i, task) in set.iter().enumerate() {
            if cancel.is_cancelled() {
                stopped = true;
                break;
            }
            progress(i as u32, "running", format!("{} ({} of {total})", task.kind, i + 1));
            let req = CompletionRequest {
                messages: task.chat_messages(),
                tools: task.tool_specs(),
                json_schema: None,
                max_tokens: None,
                seed: Some(11),
                // The everyday setting: what is measured is what the planner will mostly use.
                mode: Some(Mode::Balanced),
                model: Some(model_id.to_string()),
            };
            let task_started = Instant::now();
            let completion = match self.complete(req, None, cancel.clone()).await {
                Ok(c) => c,
                Err(e) => {
                    if cancel.is_cancelled() {
                        stopped = true;
                    } else {
                        failure = Some(e);
                    }
                    break;
                }
            };
            if completion.card.stopped || cancel.is_cancelled() {
                stopped = true;
                break;
            }
            let response = Response {
                content: completion.content.clone(),
                tool_calls: completion.tool_calls.iter().map(|c| Call { name: c.name.clone(), arguments: serde_json::from_str(&c.arguments).unwrap_or(Value::Null) }).collect(),
            };
            // Code is graded by running it; where that is not possible here the task is left out
            // rather than counted as a failure.
            let verdict = match grade::grade(&response, &task.grader, Some(self.code_runner())).await {
                Ok(v) => v,
                Err(_) => {
                    skipped += 1;
                    continue;
                }
            };
            let last = completion.card.stages.iter().rev().find(|s| s.outcome != StageOutcome::Skipped);
            let Some(stage) = last else {
                skipped += 1;
                continue;
            };
            results.push(TaskResult {
                task_id: task.id.clone(),
                kind: completion.card.kind,
                strategy: stage.strategy.clone(),
                right: verdict.passed,
                accepted: stage.outcome == StageOutcome::Accepted,
                has_tests: task.has_tests(),
                ms: task_started.elapsed().as_millis() as u64,
                info: verdict.info,
                // As the confidence check sees it: a short answer or a tool call is not judged.
                confidence: stage.confidence.filter(|c| c.tokens >= 2 && completion.tool_calls.is_empty()).map(|c| c.mean_logprob),
                failed: stage.checks.iter().filter(|c| !c.passed).map(|c| c.name.clone()).collect(),
                failed_detail: stage.checks.iter().filter(|c| !c.passed).map(|c| c.detail.chars().take(300).collect()).collect(),
            });
        }

        // What this run showed decides whether the confidence check stays on for this model.
        let mut floors = self.store.get_setting::<HashMap<String, Option<f64>>>(FLOORS_SETTING)?.unwrap_or_default();
        if !results.is_empty() {
            apply_floors(model_id, &mut results, &mut floors);
            self.store.set_setting(FLOORS_SETTING, &floors)?;
        }
        // Partial results are still observations; an empty run must not wipe an earlier one.
        if !results.is_empty() {
            // A stopped run replaces only the kinds it got to.
            let mut replaced: Vec<String> = if kinds.is_empty() && !stopped && failure.is_none() { Vec::new() } else { results.iter().map(|r| r.kind.as_str().to_string()).collect() };
            replaced.sort();
            replaced.dedup();
            self.store.replace_calibration(model_id, &replaced, &rows_from(model_id, &results, now_ms()))?;
        }
        let report = report_of(model_id, total, skipped, results, started.elapsed().as_secs_f64(), stopped, &Floors(floors));
        match failure {
            Some(e) => {
                progress(report.done, "failed", e.to_string());
                Err(e)
            }
            None => {
                let message = if stopped { format!("Stopped after {} of {total} tasks.", report.done) } else { format!("{} of {} right.", report.right, report.done) };
                progress(report.done, if stopped { "stopped" } else { "done" }, message);
                Ok(report)
            }
        }
    }

    /// Start calibrating in the background. One model at a time: a second request while one
    /// runs is refused.
    pub fn start_calibration(self: &Arc<Self>, model_id: &str) -> Result<u32> {
        let (facts, installed) = self.hub.facts(model_id)?;
        if installed.is_none() {
            return Err(Error::NotFound(format!("The model \"{model_id}\" is not installed.")));
        }
        if facts.role != Role::Chat {
            return Err(Error::Invalid("Only chat models are calibrated.".into()));
        }
        let cancel = CancellationToken::new();
        {
            let mut running = self.calibrating.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((other, _)) = running.as_ref() {
                return Err(Error::Invalid(format!("{other} is being calibrated. Wait for it to finish or stop it first.")));
            }
            *running = Some((model_id.to_string(), cancel.clone()));
        }
        let app = Arc::clone(self);
        let id = model_id.to_string();
        tokio::spawn(async move {
            let _ = app.calibrate(&id, &[], cancel).await;
            *app.calibrating.lock().unwrap_or_else(|e| e.into_inner()) = None;
        });
        Ok(tasks().len() as u32)
    }

    /// Stop the calibration in progress, if it is for this model. What was measured is kept.
    pub fn stop_calibration(&self, model_id: &str) -> bool {
        let running = self.calibrating.lock().unwrap_or_else(|e| e.into_inner());
        match running.as_ref() {
            Some((id, cancel)) if id == model_id => {
                cancel.cancel();
                true
            }
            _ => false,
        }
    }

    /// Installed chat models, smallest first: the ones calibration applies to.
    pub async fn chat_model_ids(&self) -> Result<Vec<String>> {
        Ok(self.hub.candidates().await?.into_iter().map(|c| c.model_id).collect())
    }

    /// The model being calibrated right now, if any.
    pub fn calibrating_now(&self) -> Option<String> {
        self.calibrating.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|(id, _)| id.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::route::{self, ClassifyInput};

    #[test]
    fn every_task_is_filed_under_the_kind_it_stands_for() {
        let set = tasks();
        assert!(set.len() >= 40, "the calibration set did not load");
        let mut wrong = Vec::new();
        for t in set {
            let text = &t.messages.last().unwrap().content;
            let c = route::classify(&ClassifyInput { text, has_documents: false, has_tools: !t.tools.is_empty(), has_schema: false, studio: "chat", previous: None, earlier: "" });
            if c.kind.as_str() != t.kind {
                wrong.push(format!("{}: meant {}, classified {}", t.id, t.kind, c.kind.as_str()));
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[test]
    fn graders_are_well_formed_and_tools_parse() {
        for t in tasks() {
            if grade::needs_runner(&t.grader) {
                assert!(t.grader.get("tests").and_then(|v| v.as_str()).is_some_and(|s| s.contains("assert")), "{}", t.id);
            } else {
                // An empty reply must be gradable (and wrong, except where calling nothing is right).
                let v = grade::grade_static(&Response::default(), &t.grader).unwrap_or_else(|e| panic!("{}: {e}", t.id));
                let no_call_is_right = t.grader.get("calls").and_then(|c| c.as_array()).is_some_and(|c| c.is_empty());
                assert_eq!(v.passed, no_call_is_right, "{}", t.id);
            }
            assert_eq!(t.tool_specs().len(), t.tools.len(), "{}", t.id);
        }
    }

    #[test]
    fn results_become_planner_rows() {
        let r = |id: &str, kind: TaskKind, right: bool, accepted: bool| TaskResult { task_id: id.into(), kind, strategy: "code_check".into(), right, accepted, has_tests: false, ms: 1000, info: String::new(), confidence: None, failed: Vec::new(), failed_detail: Vec::new() };
        let results = vec![
            r("a", TaskKind::Code, true, true),
            r("b", TaskKind::Code, true, false),  // a right answer the checks rejected
            r("c", TaskKind::Code, false, false), // a wrong answer the checks caught
            r("d", TaskKind::Code, false, true),  // a wrong answer that slipped through
            r("e", TaskKind::Code, false, true),
        ];
        let rows = rows_from("m", &results, 5);
        let get = |strategy: &str| rows.iter().find(|x| x.strategy == strategy).map(|x| (x.n, x.passed)).unwrap();
        assert_eq!(get("code_check"), (5, 2));
        assert_eq!(get(CHECK_WRONG), (3, 1));
        assert_eq!(get(CHECK_RIGHT), (2, 1));

        let c = crate::route::plan::Competence::from_rows(&rows);
        // Graded rows count towards competence; check rows do not.
        assert_eq!(c.expect("m", 2.0, TaskKind::Code).1, 5);
        let v = c.verifier(TaskKind::Code);
        let guess = crate::route::plan::verifier(TaskKind::Code);
        assert!((v.detect - (guess.detect * 4.0 + 1.0) / 7.0).abs() < 1e-9);
        assert!((v.false_alarm - (guess.false_alarm * 4.0 + 1.0) / 6.0).abs() < 1e-9);
        assert_eq!(c.verifier_evidence(TaskKind::Code), (3, 2));
        // A kind nobody measured keeps the built-in guess.
        assert_eq!(c.verifier(TaskKind::Math), crate::route::plan::verifier(TaskKind::Math));

        let report = report_of("m", 5, 0, results, 1.0, false, &Floors::default());
        assert_eq!((report.right, report.by_kind[0].caught, report.by_kind[0].false_alarms), (2, 1, 1));
    }

    #[test]
    fn requests_that_state_their_own_tests_are_recognised() {
        let carrying: Vec<&str> = tasks().iter().filter(|t| t.has_tests()).map(|t| t.id.as_str()).collect();
        assert_eq!(carrying, ["code-07", "code-08", "debug-07", "debug-08"]);
    }

    #[test]
    fn checks_that_run_the_requests_tests_are_measured_on_their_own() {
        let r = |id: &str, right: bool, accepted: bool| TaskResult { task_id: id.into(), kind: TaskKind::Code, strategy: "code_check".into(), right, accepted, has_tests: true, ms: 1000, info: String::new(), confidence: None, failed: Vec::new(), failed_detail: Vec::new() };
        let rows = rows_from("m", &[r("a", false, false), r("b", false, false), r("c", true, true)], 5);
        let get = |strategy: &str| rows.iter().find(|x| x.strategy == strategy).map(|x| (x.n, x.passed));
        assert_eq!(get(CHECK_TESTS_WRONG), Some((2, 2)));
        assert_eq!(get(CHECK_TESTS_RIGHT), Some((1, 0)));
        // They say nothing about the smoke test that checks other code.
        assert_eq!((get(CHECK_WRONG), get(CHECK_RIGHT)), (None, None));
        let c = crate::route::plan::Competence::from_rows(&rows);
        assert_eq!(c.verifier(TaskKind::Code), crate::route::plan::verifier(TaskKind::Code));
        assert_eq!(c.expect("m", 2.0, TaskKind::Code).1, 3);
    }

    fn judged(id: &str, kind: TaskKind, right: bool, confidence: f64, failed: &[&str]) -> TaskResult {
        TaskResult {
            task_id: id.into(),
            kind,
            strategy: "structured".into(),
            right,
            accepted: failed.is_empty(),
            has_tests: false,
            ms: 1000,
            info: String::new(),
            confidence: Some(confidence),
            failed: failed.iter().map(|s| s.to_string()).collect(),
            failed_detail: Vec::new(),
        }
    }

    #[test]
    fn a_floor_that_rejects_right_answers_is_switched_off_for_that_model() {
        // Every answer right, but the model is less sure of its tokens than the default expects.
        let mut results: Vec<TaskResult> = (0..6).map(|i| judged(&format!("x{i}"), TaskKind::Extract, true, -0.3, &["confidence"])).collect();
        assert_eq!(fit_floor(TaskKind::Extract, &results), Some(FloorFit { floor: None, caught: 0, false_alarms: 6 }));
        let mut floors = HashMap::new();
        apply_floors("flint", &mut results, &mut floors);
        assert_eq!(floors.get("flint|extract"), Some(&None));
        assert!(results.iter().all(|r| r.accepted), "the answers failed nothing else, so they now pass");
        assert_eq!(Floors(floors.clone()).get("flint", TaskKind::Extract), None);
        // Another model keeps the default.
        assert_eq!(Floors(floors.clone()).get("cobble", TaskKind::Extract), Some(-0.08));

        let rows = rows_from("flint", &results, 5);
        assert_eq!(rows.iter().find(|x| x.strategy == CHECK_RIGHT).map(|x| (x.n, x.passed)), Some((6, 0)));
        let report = report_of("flint", 6, 0, results, 1.0, false, &Floors(floors));
        assert_eq!((report.by_kind[0].false_alarms, report.by_kind[0].floor, report.by_kind[0].confidence_off), (0, None, true));
    }

    #[test]
    fn a_floor_that_catches_more_than_it_rejects_stays() {
        let mut results = vec![
            judged("a", TaskKind::Grounded, false, -0.9, &["confidence"]),
            judged("b", TaskKind::Grounded, false, -0.6, &["confidence"]),
            judged("c", TaskKind::Grounded, true, -0.4, &["confidence"]),
            judged("d", TaskKind::Grounded, true, -0.05, &[]),
            // Failed another check as well: switching confidence off would not accept it.
            judged("e", TaskKind::Grounded, true, -0.1, &["citations"]),
        ];
        assert_eq!(fit_floor(TaskKind::Grounded, &results), Some(FloorFit { floor: Some(-0.25), caught: 2, false_alarms: 1 }));
        // An earlier calibration had switched it off; this one turns it back on.
        let mut floors = HashMap::from([("pebble|grounded".to_string(), None)]);
        apply_floors("pebble", &mut results, &mut floors);
        assert!(!floors.contains_key("pebble|grounded"));
        let accepted: Vec<bool> = results.iter().map(|r| r.accepted).collect();
        assert_eq!(accepted, [false, false, false, true, false]);
    }

    #[test]
    fn kinds_without_a_default_floor_are_left_alone() {
        let mut results = vec![judged("a", TaskKind::Code, true, -2.0, &["tests"])];
        assert_eq!(fit_floor(TaskKind::Code, &results), None);
        let mut floors = HashMap::new();
        apply_floors("m", &mut results, &mut floors);
        assert!(floors.is_empty());
        assert!(!results[0].accepted);
    }
}
