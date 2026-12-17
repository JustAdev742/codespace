//! The engine boundary.
//!
//! Everything above this module (routing, verification, context building, the app) talks to a
//! model through the [`Engine`] trait and never to a particular runtime. Today there is one
//! production backend, a supervised `llama-server` process ([`llama_server`]); the in-process
//! `libllama` backend planned for phones implements the same trait.

pub mod llama_server;
pub mod pool;
pub mod scripted;

use crate::error::Result;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc::UnboundedSender;
pub use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    /// Raw JSON text of the arguments, exactly as the model produced it.
    pub arguments: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_calls: Vec<ToolCall>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
}

impl ChatMessage {
    fn new(role: &str, content: impl Into<String>) -> Self {
        ChatMessage { role: role.to_string(), content: content.into(), tool_calls: Vec::new(), tool_call_id: None }
    }
    pub fn system(content: impl Into<String>) -> Self {
        Self::new("system", content)
    }
    pub fn user(content: impl Into<String>) -> Self {
        Self::new("user", content)
    }
    pub fn assistant(content: impl Into<String>) -> Self {
        Self::new("assistant", content)
    }
    pub fn assistant_calls(content: impl Into<String>, calls: Vec<ToolCall>) -> Self {
        ChatMessage { tool_calls: calls, ..Self::new("assistant", content) }
    }
    pub fn tool(call_id: impl Into<String>, content: impl Into<String>) -> Self {
        ChatMessage { tool_call_id: Some(call_id.into()), ..Self::new("tool", content) }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    /// JSON Schema of the arguments object.
    pub parameters: serde_json::Value,
}

/// How a model is told how much to reason before it answers.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ReasoningControl {
    /// Reasoning is switched on or off through the chat template and capped by a token budget
    /// (Qwen3.5 and other hybrid models).
    #[default]
    Toggle,
    /// The model always reasons before it answers, and its chat template takes an effort level
    /// (low, medium or high) instead of an on/off switch (gpt-oss). Waystone's reasoning
    /// budgets are mapped onto those levels.
    Effort,
}

impl ReasoningControl {
    /// The effort level for a reasoning budget in tokens; 0 asks for as little as the model allows.
    pub fn effort(budget_tokens: u32) -> &'static str {
        match budget_tokens {
            0..=1024 => "low",
            1025..=3072 => "medium",
            _ => "high",
        }
    }
}

/// Room left for the reasoning a model with [`ReasoningControl::Effort`] does even when no
/// reasoning was asked for: it reasons at its lowest level, and those tokens count against
/// the reply's limit.
pub const EFFORT_FLOOR_TOKENS: u32 = 1536;

/// Typical length of that lowest-level reasoning, for estimating how long an answer will take.
pub const EFFORT_TYPICAL_TOKENS: u32 = 500;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Sampling {
    pub temperature: f32,
    pub top_p: f32,
    pub top_k: u32,
    pub presence_penalty: f32,
}

impl Sampling {
    /// Checkable work: code, maths, extraction, tool calls.
    pub const PRECISE: Sampling = Sampling { temperature: 0.3, top_p: 0.9, top_k: 20, presence_penalty: 0.0 };
    /// Reasoning with a thinking budget (the base models' recommended setting for precise work).
    pub const THINK: Sampling = Sampling { temperature: 0.6, top_p: 0.95, top_k: 20, presence_penalty: 0.0 };
    /// Everyday conversation and writing.
    pub const CHAT: Sampling = Sampling { temperature: 0.7, top_p: 0.9, top_k: 20, presence_penalty: 0.6 };
    /// Further versions of checkable work, for comparing by results (Max mode, code).
    pub const VARIED: Sampling = Sampling { temperature: 0.8, top_p: 0.95, top_k: 40, presence_penalty: 0.0 };
    /// Brainstorming and fiction.
    pub const CREATIVE: Sampling = Sampling { temperature: 1.0, top_p: 0.95, top_k: 40, presence_penalty: 0.8 };
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Thinking {
    Off,
    On { budget_tokens: u32 },
}

#[derive(Debug, Clone)]
pub struct ChatRequest {
    pub messages: Vec<ChatMessage>,
    pub max_tokens: u32,
    pub sampling: Sampling,
    pub thinking: Thinking,
    pub tools: Vec<ToolSpec>,
    /// When set, output is constrained to this JSON Schema by the engine's grammar sampler.
    pub json_schema: Option<serde_json::Value>,
    /// Ask for per-token log-probabilities so the router can judge confidence.
    pub logprobs: bool,
    pub seed: Option<u64>,
}

impl ChatRequest {
    pub fn new(messages: Vec<ChatMessage>) -> Self {
        ChatRequest {
            messages,
            max_tokens: 1024,
            sampling: Sampling::PRECISE,
            thinking: Thinking::Off,
            tools: Vec::new(),
            json_schema: None,
            logprobs: false,
            seed: None,
        }
    }
}

/// A streamed fragment of a reply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delta {
    Text(String),
    Reasoning(String),
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
pub struct Usage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    /// Prompt tokens served from the engine's KV cache instead of being recomputed.
    pub cached_tokens: u32,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
pub struct Timings {
    pub prompt_ms: f64,
    pub gen_ms: f64,
    pub prompt_tps: f64,
    pub gen_tps: f64,
}

/// Summary of the answer's token log-probabilities (reasoning tokens excluded).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Confidence {
    pub mean_logprob: f64,
    pub min_logprob: f64,
    /// Mean over the last [`Confidence::TAIL`] tokens, where a final answer usually sits.
    #[serde(default)]
    pub tail_logprob: f64,
    pub tokens: u32,
}

impl Confidence {
    pub const TAIL: usize = 16;
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Finish {
    Stop,
    Length,
    ToolCalls,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatOutcome {
    pub content: String,
    pub reasoning: String,
    pub tool_calls: Vec<ToolCall>,
    pub finish: Finish,
    pub usage: Usage,
    pub timings: Timings,
    pub confidence: Option<Confidence>,
    pub wall_ms: u64,
}

#[async_trait]
pub trait Engine: Send + Sync {
    /// Catalog or import id of the model this engine serves.
    fn model_id(&self) -> &str;
    /// Context window this instance was loaded with, in tokens.
    fn context_tokens(&self) -> u32;
    /// Run one chat completion. Fragments are sent to `sink` as they are produced. Cancelling
    /// `cancel` stops generation and returns what was produced so far with `Finish::Cancelled`.
    async fn chat(&self, req: ChatRequest, sink: Option<UnboundedSender<Delta>>, cancel: CancellationToken) -> Result<ChatOutcome>;
    async fn count_tokens(&self, text: &str) -> Result<usize>;
    async fn embed(&self, inputs: &[String]) -> Result<Vec<Vec<f32>>>;
    /// Resident memory of the engine in MiB, when the platform can tell. Includes pages of the
    /// model file the system keeps cached, which it can take back whenever it needs to.
    fn rss_mb(&self) -> Option<u64>;
    /// Memory only unloading this engine gives back, in MiB: its private memory (weights it
    /// copied into its own buffers, the KV cache, scratch space). Cached pages of the model
    /// file are left out: the system already counts those as available. Platforms that cannot
    /// tell the two apart report all resident memory.
    fn private_mb(&self) -> Option<u64> {
        self.rss_mb()
    }
    /// Resident pages of the model file this engine reads for every token, in MiB. The system
    /// counts them as reclaimable cache, but reclaiming them would make the engine read its
    /// weights from storage again. `None` when the engine does not keep its weights mapped.
    fn mapped_mb(&self) -> Option<u64> {
        None
    }
    /// Memory the model holds while loaded: what only unloading frees plus the model-file
    /// pages it reads for every token. The same figure whether the weights were copied into
    /// private buffers or are read from the mapped file.
    fn held_mb(&self) -> Option<u64> {
        self.private_mb().map(|p| p + self.mapped_mb().unwrap_or(0))
    }
    fn is_alive(&self) -> bool;
    /// Wall-clock time the model took to become ready, in milliseconds.
    fn load_ms(&self) -> u64;
    async fn shutdown(&self);
}
