//! Stateless completion: the whole Wayfinder pipeline for a list of messages, without a
//! stored conversation. This is what the OpenAI-compatible endpoint calls, so other local
//! tools (and the evaluation suite) get the same routing, checks and repairs as the app.

use super::App;
use super::chat::Planned;
use crate::context::Parts;
use crate::engine::{ChatMessage, Finish, ToolCall, ToolSpec};
use crate::error::{Error, Result};
use crate::route::card::RouteCard;
use crate::route::{self, ClassifyInput, Mode};
use crate::turn::{TurnEvent, TurnInput};
use crate::util::estimate_tokens;
use tokio::sync::mpsc::UnboundedSender;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Default)]
pub struct CompletionRequest {
    pub messages: Vec<ChatMessage>,
    /// The caller's own tools. Calls to them are returned, never executed.
    pub tools: Vec<ToolSpec>,
    pub json_schema: Option<serde_json::Value>,
    pub max_tokens: Option<u32>,
    pub seed: Option<u64>,
    pub mode: Option<Mode>,
    /// Use this model without routing. `None` lets Wayfinder choose.
    pub model: Option<String>,
}

/// What Wayfinder would do with a request: how it is classified and the plan, with every
/// model that was considered. Nothing is run.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Preview {
    pub classification: route::Classification,
    pub plan: route::Plan,
    /// Per kind of check: the chance a wrong answer is caught and a right one rejected, and
    /// how many calibration answers stand behind those figures.
    pub checks: CheckQuality,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct CheckQuality {
    pub detect: f64,
    pub false_alarm: f64,
    pub wrong_seen: u32,
    pub right_seen: u32,
}

#[derive(Debug, Clone)]
pub struct Completion {
    pub content: String,
    pub reasoning: String,
    pub tool_calls: Vec<ToolCall>,
    pub finish: Finish,
    pub card: RouteCard,
}

impl App {
    /// Classify a request and plan it without running anything. This is the planner the app
    /// uses, on the models installed and the calibration stored on this device.
    pub async fn preview(&self, text: &str, mode: Option<Mode>, model: Option<&str>, has_tools: bool) -> Result<Preview> {
        let classification = route::classify(&ClassifyInput { text, has_documents: false, has_tools, has_schema: false, studio: "chat", previous: None, earlier: "" });
        let mode = mode.unwrap_or(self.settings().mode);
        let Planned { plan, .. } = self.plan_for(&classification, mode, model, 220 + estimate_tokens(text), 0).await?;
        let competence = self.hub.competence()?;
        let runner = self.code_runner();
        let can_run_code = self.settings().run_checks && runner.sandbox().isolation().confines_files();
        let v = competence.verifier_for(&classification, can_run_code);
        let (wrong_seen, right_seen) = competence.verifier_evidence_for(&classification, can_run_code);
        Ok(Preview { classification, plan, checks: CheckQuality { detect: v.detect, false_alarm: v.false_alarm, wrong_seen, right_seen } })
    }

    pub async fn complete(&self, req: CompletionRequest, events: Option<UnboundedSender<TurnEvent>>, cancel: CancellationToken) -> Result<Completion> {
        // System messages become the instructions; the rest is the conversation.
        let mut instructions = String::new();
        let mut turns: Vec<ChatMessage> = Vec::new();
        for m in req.messages {
            if m.role == "system" || m.role == "developer" {
                if !instructions.is_empty() {
                    instructions.push_str("\n\n");
                }
                instructions.push_str(m.content.trim());
            } else {
                turns.push(m);
            }
        }
        let Some(last) = turns.last() else {
            return Err(Error::Invalid("The request has no messages to answer.".into()));
        };
        // Either a user message is being answered, or tool results are being handed back.
        let (user, history) = match last.role.as_str() {
            "user" => (last.content.clone(), &turns[..turns.len() - 1]),
            "tool" => (String::new(), &turns[..]),
            _ => return Err(Error::Invalid("The last message must come from the user or be a tool result.".into())),
        };
        let question = if user.is_empty() { history.iter().rev().find(|m| m.role == "user").map(|m| m.content.clone()).unwrap_or_default() } else { user.clone() };
        let earlier = route::earlier_user_text(history.iter().filter(|m| m.role == "user" && m.content != question).map(|m| m.content.as_str()));
        let classification = route::classify(&ClassifyInput { text: &question, has_documents: false, has_tools: !req.tools.is_empty(), has_schema: req.json_schema.is_some(), studio: "chat", previous: None, earlier: &earlier });

        let settings = self.settings();
        let mode = req.mode.unwrap_or(settings.mode);
        let history_tokens: usize = history.iter().map(|m| estimate_tokens(&m.content) + 6).sum();
        let tool_tokens: usize = req.tools.iter().map(|t| estimate_tokens(&t.description) + estimate_tokens(&t.parameters.to_string()) + 16).sum();
        let fixed_tokens = 220 + estimate_tokens(&instructions) + estimate_tokens(&user) + tool_tokens;
        let Planned { plan, .. } = self.plan_for(&classification, mode, req.model.as_deref(), fixed_tokens, history_tokens).await?;

        let date = chrono::Local::now().format("%A %-d %B %Y").to_string();
        let input = TurnInput {
            parts: Parts { studio: "chat", kind: classification.kind, instructions: &instructions, memory: &[], summary: "", history, user: &user, passages: &[], date: &date, guidance: "" },
            classification: classification.clone(),
            plan,
            tools: req.tools,
            json_schema: req.json_schema,
            seed: req.seed,
            max_tokens: req.max_tokens,
            retrieval: None,
            floors: self.floors(),
        };
        let output = self.runner.run(input, events, cancel).await?;
        self.record_stats(&output.card);
        Ok(Completion { content: output.content, reasoning: output.reasoning, tool_calls: output.tool_calls, finish: output.finish, card: output.card })
    }
}
