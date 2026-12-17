//! The route card: a record of how an answer was produced.
//!
//! Every assistant message carries one. It says what kind of request Wayfinder took it to be,
//! which models it considered and why, what each stage did, which checks ran and whether they
//! passed. It is stored with the message and shown in the app, so routing is never a black box.

use super::classify::{Classification, Difficulty, TaskKind};
use super::plan::{Considered, Mode, Plan, Rung};
use crate::assay::Check;
use crate::engine::Confidence;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StageOutcome {
    /// Every check passed (or there was nothing to check).
    Accepted,
    /// A check failed and the same model was asked to correct its answer.
    Repair,
    /// A check failed and the task moved to the next model.
    Escalate,
    /// A check failed but nothing better was available; the answer is shown with a warning.
    BestAvailable,
    /// The model could not be run (for example, not enough memory).
    Skipped,
    /// The user stopped the answer.
    Stopped,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Stage {
    pub model_id: String,
    pub name: String,
    pub strategy: String,
    /// 0 for the first try, then 1, 2 … for repairs.
    pub attempt: u8,
    pub think_budget: u32,
    pub load_ms: u64,
    pub ms: u64,
    pub prompt_tokens: u32,
    pub cached_tokens: u32,
    pub completion_tokens: u32,
    pub gen_tps: f64,
    pub prompt_tps: f64,
    pub confidence: Option<Confidence>,
    pub checks: Vec<Check>,
    pub outcome: StageOutcome,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SourceRef {
    pub n: usize,
    pub document_id: String,
    pub document: String,
    pub chunk_id: i64,
    pub cited: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Answered {
    pub model_id: String,
    pub name: String,
    pub base_model: String,
    pub publisher: String,
}

/// One tool use by the coding assistant.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentStep {
    pub tool: String,
    /// The arguments as the model gave them (the raw text when they were not valid JSON).
    pub arguments: serde_json::Value,
    /// What the tool returned, shortened.
    pub result: String,
    pub ok: bool,
    /// `None`: nothing needed approval. "auto": allowed by the workspace's settings.
    /// "allowed" or "denied": the user's decision.
    pub approval: Option<String>,
    /// What the assistant said before using the tool.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub said: Option<String>,
}

/// What the coding assistant did during an agent turn.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct AgentTrace {
    pub steps: Vec<AgentStep>,
    /// Files created or changed, relative to the workspace.
    pub changed_files: Vec<String>,
    /// Model calls made.
    pub rounds: u32,
    /// The task ended at the step limit instead of finishing by itself.
    pub hit_limit: bool,
    /// Times the assistant was sent back to check its change before finishing.
    #[serde(default)]
    pub nudges: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteCard {
    pub kind: TaskKind,
    pub kind_label: String,
    pub difficulty: Difficulty,
    pub mode: Mode,
    pub signals: Vec<String>,
    pub planned: Vec<Rung>,
    pub considered: Vec<Considered>,
    pub notes: Vec<String>,
    pub expected_p: f64,
    pub expected_seconds: f64,
    pub stages: Vec<Stage>,
    pub answered_by: Option<Answered>,
    /// `Some(true)`: checks ran and passed. `Some(false)`: a check failed and the answer is
    /// shown anyway. `None`: this kind of answer has no mechanical check.
    pub verified: Option<bool>,
    pub escalations: u32,
    pub repairs: u32,
    pub total_ms: u64,
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub sources: Vec<SourceRef>,
    /// How passages were chosen: whole_document, keyword or hybrid.
    pub retrieval: Option<String>,
    /// Earlier turns that no longer fit the answering model's context window.
    pub dropped_turns: usize,
    pub stopped: bool,
    /// Everything ran on this device. Always true: Waystone has no remote inference path.
    pub local: bool,
    /// Agent turns in the Code Studio: the tools used and the files changed.
    #[serde(default)]
    pub agent: Option<AgentTrace>,
}

impl RouteCard {
    pub fn new(classification: &Classification, plan: &Plan) -> RouteCard {
        RouteCard {
            kind: classification.kind,
            kind_label: classification.kind.label().to_string(),
            difficulty: classification.difficulty,
            mode: plan.mode,
            signals: classification.signals.clone(),
            planned: plan.rungs.clone(),
            considered: plan.considered.clone(),
            notes: plan.notes.clone(),
            expected_p: plan.expected_p,
            expected_seconds: plan.expected_seconds,
            stages: Vec::new(),
            answered_by: None,
            verified: None,
            escalations: 0,
            repairs: 0,
            total_ms: 0,
            prompt_tokens: 0,
            completion_tokens: 0,
            sources: Vec::new(),
            retrieval: None,
            dropped_turns: 0,
            stopped: false,
            local: true,
            agent: None,
        }
    }

    /// One line for logs and compact views.
    pub fn summary(&self) -> String {
        let who = self.answered_by.as_ref().map(|a| a.name.as_str()).unwrap_or("no model");
        let checks = match self.verified {
            Some(true) => "checks passed",
            Some(false) => "a check failed",
            None => "nothing to check",
        };
        let mut s = format!("{} → {} ({checks}", self.kind_label, who);
        if self.repairs > 0 {
            s.push_str(&format!(", {} repair{}", self.repairs, if self.repairs == 1 { "" } else { "s" }));
        }
        if self.escalations > 0 {
            s.push_str(&format!(", {} escalation{}", self.escalations, if self.escalations == 1 { "" } else { "s" }));
        }
        s.push_str(&format!(", {:.1} s)", self.total_ms as f64 / 1000.0));
        s
    }
}
