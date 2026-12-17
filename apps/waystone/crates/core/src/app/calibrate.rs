//! On-device calibration. A fixed set of tasks with known answers is run on one installed
//! model through the same pipeline as real requests (classify, plan, generate, check, repair).
//! Two things are recorded, and the planner reads both:
//!
//! * how often the model's final answer was right, per kind of task;
//! * how often the checks told right from wrong: of the wrong answers, how many were caught,
//!   and of the right ones, how many were rejected.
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
use crate::util::now_ms;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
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

fn report_of(model_id: &str, total: u32, skipped: u32, results: Vec<TaskResult>, seconds: f64, stopped: bool) -> CalibrationReport {
    let mut kinds: BTreeMap<String, KindReport> = BTreeMap::new();
    for r in &results {
        let k = kinds.entry(r.kind.as_str().to_string()).or_insert_with(|| KindReport { kind: r.kind.as_str().to_string(), ..Default::default() });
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
            });
        }

        // Partial results are still observations; an empty run must not wipe an earlier one.
        if !results.is_empty() {
            // A stopped run replaces only the kinds it got to.
            let mut replaced: Vec<String> = if kinds.is_empty() && !stopped && failure.is_none() { Vec::new() } else { results.iter().map(|r| r.kind.as_str().to_string()).collect() };
            replaced.sort();
            replaced.dedup();
            self.store.replace_calibration(model_id, &replaced, &rows_from(model_id, &results, now_ms()))?;
        }
        let report = report_of(model_id, total, skipped, results, started.elapsed().as_secs_f64(), stopped);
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
        let r = |id: &str, kind: TaskKind, right: bool, accepted: bool| TaskResult { task_id: id.into(), kind, strategy: "code_check".into(), right, accepted, has_tests: false, ms: 1000, info: String::new() };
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

        let report = report_of("m", 5, 0, results, 1.0, false);
        assert_eq!((report.right, report.by_kind[0].caught, report.by_kind[0].false_alarms), (2, 1, 1));
    }

    #[test]
    fn requests_that_state_their_own_tests_are_recognised() {
        let carrying: Vec<&str> = tasks().iter().filter(|t| t.has_tests()).map(|t| t.id.as_str()).collect();
        assert_eq!(carrying, ["code-07", "code-08", "debug-07", "debug-08"]);
    }

    #[test]
    fn checks_that_run_the_requests_tests_are_measured_on_their_own() {
        let r = |id: &str, right: bool, accepted: bool| TaskResult { task_id: id.into(), kind: TaskKind::Code, strategy: "code_check".into(), right, accepted, has_tests: true, ms: 1000, info: String::new() };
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
}
