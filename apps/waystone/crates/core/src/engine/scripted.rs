//! A deterministic engine for tests.
//!
//! This is a test double, compiled only for tests or with the `test-util` feature. It is never
//! part of a release build, so the product cannot answer from a script.

#![cfg(any(test, feature = "test-util"))]

use super::{ChatOutcome, ChatRequest, Confidence, Delta, Engine, Finish, Timings, ToolCall, Usage};
use crate::error::{Error, Result};
use async_trait::async_trait;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;
use tokio::sync::mpsc::UnboundedSender;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Default)]
pub struct Scripted {
    pub content: String,
    pub reasoning: String,
    pub tool_calls: Vec<ToolCall>,
    pub mean_logprob: Option<f64>,
    pub fail: Option<String>,
}

impl Scripted {
    pub fn text(s: impl Into<String>) -> Self {
        Scripted { content: s.into(), ..Default::default() }
    }
    pub fn call(name: &str, arguments: &str) -> Self {
        Scripted { tool_calls: vec![ToolCall { id: format!("call_{name}"), name: name.into(), arguments: arguments.into() }], ..Default::default() }
    }
    pub fn confident(mut self, mean_logprob: f64) -> Self {
        self.mean_logprob = Some(mean_logprob);
        self
    }
}

type Script = Box<dyn Fn(&ChatRequest) -> Scripted + Send + Sync>;
type EmbedFn = Box<dyn Fn(&str) -> Vec<f32> + Send + Sync>;

pub struct ScriptedEngine {
    id: String,
    ctx: u32,
    script: Script,
    pub delay_per_chunk: Duration,
    pub calls: AtomicU32,
    pub requests: Mutex<Vec<ChatRequest>>,
    alive: AtomicBool,
    pub rss: Option<u64>,
    embedder: Option<EmbedFn>,
}

impl ScriptedEngine {
    pub fn new(id: &str, script: impl Fn(&ChatRequest) -> Scripted + Send + Sync + 'static) -> Self {
        ScriptedEngine {
            id: id.to_string(),
            ctx: 8192,
            script: Box::new(script),
            delay_per_chunk: Duration::ZERO,
            calls: AtomicU32::new(0),
            requests: Mutex::new(Vec::new()),
            alive: AtomicBool::new(true),
            rss: Some(100),
            embedder: None,
        }
    }
    /// Replace the default bag-of-letters embedding with a custom function.
    pub fn with_embedder(mut self, f: impl Fn(&str) -> Vec<f32> + Send + Sync + 'static) -> Self {
        self.embedder = Some(Box::new(f));
        self
    }
    pub fn with_ctx(mut self, ctx: u32) -> Self {
        self.ctx = ctx;
        self
    }
    pub fn kill(&self) {
        self.alive.store(false, Ordering::SeqCst);
    }
    pub fn call_count(&self) -> u32 {
        self.calls.load(Ordering::SeqCst)
    }
}

#[async_trait]
impl Engine for ScriptedEngine {
    fn model_id(&self) -> &str {
        &self.id
    }
    fn context_tokens(&self) -> u32 {
        self.ctx
    }
    async fn chat(&self, req: ChatRequest, sink: Option<UnboundedSender<Delta>>, cancel: CancellationToken) -> Result<ChatOutcome> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.requests.lock().unwrap().push(req.clone());
        let s = (self.script)(&req);
        if let Some(msg) = s.fail {
            return Err(Error::Engine(msg));
        }
        let mut content = String::new();
        let mut cancelled = false;
        if !s.reasoning.is_empty() {
            if let Some(tx) = &sink {
                let _ = tx.send(Delta::Reasoning(s.reasoning.clone()));
            }
        }
        for piece in s.content.split_inclusive(' ') {
            if cancel.is_cancelled() {
                cancelled = true;
                break;
            }
            if !self.delay_per_chunk.is_zero() {
                tokio::time::sleep(self.delay_per_chunk).await;
            }
            content.push_str(piece);
            if let Some(tx) = &sink {
                let _ = tx.send(Delta::Text(piece.to_string()));
            }
        }
        let n = crate::util::estimate_tokens(&content) as u32;
        let prompt: usize = req.messages.iter().map(|m| crate::util::estimate_tokens(&m.content)).sum();
        Ok(ChatOutcome {
            finish: if cancelled {
                Finish::Cancelled
            } else if !s.tool_calls.is_empty() {
                Finish::ToolCalls
            } else {
                Finish::Stop
            },
            content,
            reasoning: s.reasoning,
            tool_calls: s.tool_calls,
            usage: Usage { prompt_tokens: prompt as u32, completion_tokens: n, cached_tokens: 0 },
            timings: Timings { prompt_ms: 1.0, gen_ms: n as f64 * 10.0, prompt_tps: 1000.0, gen_tps: 100.0 },
            confidence: s.mean_logprob.map(|m| Confidence { mean_logprob: m, min_logprob: m * 3.0, tail_logprob: m, tokens: n.max(1) }),
            wall_ms: 1,
        })
    }
    async fn count_tokens(&self, text: &str) -> Result<usize> {
        Ok(crate::util::estimate_tokens(text))
    }
    async fn embed(&self, inputs: &[String]) -> Result<Vec<Vec<f32>>> {
        if let Some(f) = &self.embedder {
            return Ok(inputs.iter().map(|t| f(t)).collect());
        }
        // Bag-of-letters vectors: deterministic and good enough to test the plumbing.
        Ok(inputs
            .iter()
            .map(|t| {
                let mut v = vec![0f32; 26];
                for c in t.to_ascii_lowercase().bytes().filter(u8::is_ascii_lowercase) {
                    v[(c - b'a') as usize] += 1.0;
                }
                let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-6);
                v.iter().map(|x| x / norm).collect()
            })
            .collect())
    }
    fn rss_mb(&self) -> Option<u64> {
        self.rss
    }
    fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }
    fn load_ms(&self) -> u64 {
        1
    }
    async fn shutdown(&self) {
        self.kill();
    }
}
