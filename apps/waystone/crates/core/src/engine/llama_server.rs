//! A supervised `llama-server` worker process.
//!
//! One worker serves one model. The worker listens on loopback only, on a port chosen by the
//! OS, and requires a random API key that is handed to it through its environment (never the
//! command line, which other local users could read). It is started with `--offline`, so the
//! engine itself can never fetch anything from the network.
//!
//! The supervisor owns the child: it watches for exit, keeps the tail of the log for
//! diagnostics, classifies out-of-memory deaths, and kills the worker when Waystone exits.

use super::{ChatMessage, ChatOutcome, ChatRequest, Confidence, Delta, EFFORT_FLOOR_TOKENS, Engine, Finish, ReasoningControl, Sampling, Thinking, Timings, ToolCall, Usage};
use crate::error::{Error, Result};
use async_trait::async_trait;
use futures_util::StreamExt;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::Notify;
use tokio::sync::mpsc::UnboundedSender;
use tokio_util::sync::CancellationToken;

const LOG_LINES: usize = 200;

#[derive(Debug, Clone)]
pub struct LlamaServerConfig {
    pub binary: PathBuf,
    pub model_path: PathBuf,
    pub model_id: String,
    pub ctx: u32,
    pub threads: usize,
    /// `Some(false)` forces CPU even when the engine can see a GPU (battery saver).
    pub use_gpu: Option<bool>,
    /// Host RAM the engine may spend on cached prompts, in MiB. 0 disables the cache.
    pub cache_ram_mb: u32,
    pub embedding: bool,
    pub extra_args: Vec<String>,
    pub startup_timeout: Duration,
    /// Address-space cap for the worker in MiB (Unix). Used to exercise low-memory handling.
    pub memory_limit_mb: Option<u64>,
    /// Let llama.cpp copy the weights into its own repacked buffers at load (its default).
    /// Off by default: measured on this project's machine, the copy doubled the memory a
    /// model holds while generating no faster for the 2B and 4B models (docs/MEASUREMENTS.md).
    /// With it off the weights are read from the memory-mapped file, which the system can
    /// share and reclaim instead of the process having to be killed under memory pressure.
    pub repack: bool,
    /// How this model is told how much to reason.
    pub reasoning: ReasoningControl,
    /// The publisher's recommended sampling, used instead of Waystone's per-task settings for
    /// models that are documented to need it.
    pub sampling: Option<Sampling>,
}

impl LlamaServerConfig {
    pub fn new(binary: impl Into<PathBuf>, model_path: impl Into<PathBuf>, model_id: impl Into<String>) -> Self {
        LlamaServerConfig {
            binary: binary.into(),
            model_path: model_path.into(),
            model_id: model_id.into(),
            ctx: 8192,
            threads: 4,
            use_gpu: None,
            cache_ram_mb: 512,
            embedding: false,
            extra_args: Vec::new(),
            startup_timeout: Duration::from_secs(180),
            memory_limit_mb: None,
            repack: false,
            reasoning: ReasoningControl::Toggle,
            sampling: None,
        }
    }
}

#[derive(Debug, Default)]
struct ExitInfo {
    code: Option<i32>,
    signal: Option<i32>,
}

pub struct LlamaServer {
    cfg: LlamaServerConfig,
    base: String,
    key: String,
    http: reqwest::Client,
    pid: u32,
    alive: Arc<AtomicBool>,
    stop: Arc<Notify>,
    stopped: Arc<Notify>,
    log: Arc<Mutex<VecDeque<String>>>,
    exit: Arc<Mutex<ExitInfo>>,
    load_ms: u64,
    in_flight: AtomicU32,
}

fn free_port() -> Result<u16> {
    let l = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    Ok(l.local_addr()?.port())
}

/// Text that the engine prints when an allocation fails.
fn looks_like_oom(log: &str) -> bool {
    let l = log.to_ascii_lowercase();
    ["failed to allocate", "bad_alloc", "out of memory", "cannot allocate memory", "failed to mmap", "unable to allocate", "insufficient memory"]
        .iter()
        .any(|m| l.contains(m))
}

impl LlamaServer {
    /// Start a worker and wait until the model is loaded and ready to serve.
    pub async fn spawn(cfg: LlamaServerConfig) -> Result<Arc<LlamaServer>> {
        if !cfg.binary.is_file() {
            return Err(Error::Engine(format!("the inference engine was not found at {}", cfg.binary.display())));
        }
        if !cfg.model_path.is_file() {
            return Err(Error::NotFound(format!("model file {} is missing", cfg.model_path.display())));
        }
        let port = free_port()?;
        let key = crate::util::random_token();
        let mut cmd = tokio::process::Command::new(&cfg.binary);
        cmd.arg("-m").arg(&cfg.model_path);
        cmd.args(["--host", "127.0.0.1", "--port"]).arg(port.to_string());
        cmd.arg("-c").arg(cfg.ctx.to_string());
        cmd.arg("-t").arg(cfg.threads.max(1).to_string());
        cmd.args(["-np", "1", "--no-webui", "--offline", "--ctx-checkpoints", "8"]);
        cmd.arg("--cache-ram").arg(cfg.cache_ram_mb.to_string());
        if cfg.use_gpu == Some(false) {
            cmd.args(["--device", "none"]);
        }
        if cfg.embedding {
            cmd.arg("--embedding");
        }
        if !cfg.repack {
            cmd.arg("--no-repack");
        }
        cmd.args(&cfg.extra_args);
        cmd.env("LLAMA_API_KEY", &key).env_remove("HF_TOKEN").env_remove("LLAMA_ARG_HF_REPO");
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        #[cfg(unix)]
        {
            let limit = cfg.memory_limit_mb;
            // SAFETY: only async-signal-safe libc calls are made between fork and exec.
            unsafe {
                cmd.pre_exec(move || {
                    #[cfg(target_os = "linux")]
                    {
                        // The worker must not outlive Waystone, even if Waystone is killed.
                        libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                    }
                    if let Some(mb) = limit {
                        let bytes = (mb as libc::rlim_t).saturating_mul(1 << 20);
                        let lim = libc::rlimit { rlim_cur: bytes, rlim_max: bytes };
                        libc::setrlimit(libc::RLIMIT_AS, &lim);
                    }
                    Ok(())
                });
            }
        }
        let started = Instant::now();
        let mut child = cmd.spawn().map_err(|e| Error::Engine(format!("could not start the inference engine: {e}")))?;
        let pid = child.id().unwrap_or(0);
        let log: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::with_capacity(LOG_LINES)));
        for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Send + Unpin>), child.stderr.take().map(|s| Box::new(s) as _)]
            .into_iter()
            .flatten()
        {
            let log = log.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stream).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let mut l = log.lock().unwrap();
                    if l.len() == LOG_LINES {
                        l.pop_front();
                    }
                    l.push_back(line);
                }
            });
        }

        let alive = Arc::new(AtomicBool::new(true));
        let stop = Arc::new(Notify::new());
        let stopped = Arc::new(Notify::new());
        let exit = Arc::new(Mutex::new(ExitInfo::default()));
        {
            let (alive, stop, stopped, exit) = (alive.clone(), stop.clone(), stopped.clone(), exit.clone());
            tokio::spawn(async move {
                let status = tokio::select! {
                    s = child.wait() => s.ok(),
                    _ = stop.notified() => {
                        #[cfg(unix)]
                        if pid != 0 {
                            // SAFETY: plain signal to a child we own.
                            unsafe { libc::kill(pid as i32, libc::SIGTERM) };
                        }
                        match tokio::time::timeout(Duration::from_secs(3), child.wait()).await {
                            Ok(s) => s.ok(),
                            Err(_) => {
                                let _ = child.start_kill();
                                child.wait().await.ok()
                            }
                        }
                    }
                };
                if let Some(s) = status {
                    let mut e = exit.lock().unwrap();
                    e.code = s.code();
                    #[cfg(unix)]
                    {
                        use std::os::unix::process::ExitStatusExt;
                        e.signal = s.signal();
                    }
                }
                alive.store(false, Ordering::SeqCst);
                stopped.notify_waiters();
            });
        }

        crate::util::init_tls();
        let http = reqwest::Client::builder()
            .no_proxy() // loopback traffic must never be handed to a proxy
            .connect_timeout(Duration::from_secs(2))
            .pool_idle_timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| Error::Engine(e.to_string()))?;
        let server = LlamaServer {
            base: format!("http://127.0.0.1:{port}"),
            key,
            http,
            pid,
            alive,
            stop,
            stopped,
            log,
            exit,
            load_ms: 0,
            in_flight: AtomicU32::new(0),
            cfg,
        };
        match server.wait_ready(started).await {
            Ok(()) => {
                let mut server = server;
                server.load_ms = started.elapsed().as_millis() as u64;
                tracing::info!(model = %server.cfg.model_id, load_ms = server.load_ms, ctx = server.cfg.ctx, "engine ready");
                Ok(Arc::new(server))
            }
            Err(e) => {
                server.stop.notify_one();
                Err(e)
            }
        }
    }

    async fn wait_ready(&self, started: Instant) -> Result<()> {
        loop {
            if !self.alive.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(100)).await; // let the log readers drain
                return Err(self.death_error("while loading the model"));
            }
            if started.elapsed() > self.cfg.startup_timeout {
                return Err(Error::Engine(format!(
                    "the model did not finish loading within {} s",
                    self.cfg.startup_timeout.as_secs()
                )));
            }
            let r = self.http.get(format!("{}/health", self.base)).timeout(Duration::from_secs(2)).send().await;
            if let Ok(resp) = r {
                if resp.status().is_success() {
                    return Ok(());
                }
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
    }

    /// The last lines the worker printed.
    /// Process id of the engine's worker (0 if the system did not report one).
    pub fn pid(&self) -> u32 {
        self.pid
    }

    pub fn log_tail(&self, lines: usize) -> String {
        let l = self.log.lock().unwrap();
        l.iter().rev().take(lines).rev().cloned().collect::<Vec<_>>().join("\n")
    }

    fn death_error(&self, when: &str) -> Error {
        let tail = self.log_tail(12);
        let exit = self.exit.lock().unwrap();
        // SIGKILL without our asking is what the kernel's OOM killer (and Android's low-memory
        // killer) sends; allocation failures are reported in the log instead.
        if exit.signal == Some(9) || looks_like_oom(&tail) {
            return Error::Memory(format!("the model engine ran out of memory {when}"));
        }
        let how = match (exit.code, exit.signal) {
            (_, Some(s)) => format!("was stopped by signal {s}"),
            (Some(c), _) => format!("exited with code {c}"),
            _ => "stopped".to_string(),
        };
        let last = tail.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").to_string();
        Error::Engine(format!("the model engine {how} {when}. {}", crate::util::clip(&last, 240)))
    }

    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http.request(method, format!("{}{}", self.base, path)).bearer_auth(&self.key)
    }

    fn message_json(m: &ChatMessage) -> Value {
        let mut v = json!({"role": m.role, "content": m.content});
        if !m.tool_calls.is_empty() {
            v["tool_calls"] = m
                .tool_calls
                .iter()
                .map(|c| json!({"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments}}))
                .collect();
        }
        if let Some(id) = &m.tool_call_id {
            v["tool_call_id"] = json!(id);
        }
        v
    }

    fn body(req: &ChatRequest, reasoning: ReasoningControl, model_sampling: Option<Sampling>) -> Value {
        let sampling = model_sampling.unwrap_or(req.sampling);
        let mut body = json!({
            "messages": req.messages.iter().map(Self::message_json).collect::<Vec<_>>(),
            "max_tokens": req.max_tokens,
            "stream": true,
            "stream_options": {"include_usage": true},
            "cache_prompt": true,
            "temperature": sampling.temperature,
            "top_p": sampling.top_p,
            "top_k": sampling.top_k,
            "presence_penalty": sampling.presence_penalty,
        });
        match (reasoning, req.thinking) {
            (ReasoningControl::Toggle, Thinking::Off) => body["chat_template_kwargs"] = json!({"enable_thinking": false}),
            (ReasoningControl::Toggle, Thinking::On { budget_tokens }) => {
                body["chat_template_kwargs"] = json!({"enable_thinking": true});
                body["reasoning_budget_tokens"] = json!(budget_tokens);
            }
            // The model reasons whatever is asked, so its lowest level stands in for "off" and
            // the reasoning gets room of its own on top of the answer's.
            (ReasoningControl::Effort, Thinking::Off) => {
                body["chat_template_kwargs"] = json!({"reasoning_effort": ReasoningControl::effort(0), "model_identity": MODEL_IDENTITY});
                body["max_tokens"] = json!(req.max_tokens + EFFORT_FLOOR_TOKENS);
            }
            (ReasoningControl::Effort, Thinking::On { budget_tokens }) => {
                body["chat_template_kwargs"] = json!({"reasoning_effort": ReasoningControl::effort(budget_tokens), "model_identity": MODEL_IDENTITY});
            }
        }
        if !req.tools.is_empty() {
            body["tools"] = req
                .tools
                .iter()
                .map(|t| json!({"type": "function", "function": {"name": t.name, "description": t.description, "parameters": t.parameters}}))
                .collect();
        }
        if let Some(schema) = &req.json_schema {
            body["response_format"] = json!({"type": "json_schema", "json_schema": {"name": "reply", "strict": true, "schema": schema}});
        }
        // The engine cannot report token probabilities while streaming a reply that may
        // contain tool calls, so confidence is only available for requests without tools.
        if req.logprobs && req.tools.is_empty() {
            body["logprobs"] = json!(true);
            body["top_logprobs"] = json!(1);
        }
        if let Some(seed) = req.seed {
            body["seed"] = json!(seed);
        }
        body
    }
}

/// The first line of the system turn for models whose chat template writes an identity of
/// its own there. gpt-oss's template otherwise opens every conversation with "You are
/// ChatGPT, a large language model trained by OpenAI." and moves Waystone's system prompt,
/// which names the model actually answering and its publisher, into a developer turn below.
const MODEL_IDENTITY: &str = "You are Waystone, a private AI assistant that runs entirely on this device.";

/// Accumulates the pieces of a streamed chat completion.
#[derive(Default)]
struct Accumulator {
    content: String,
    reasoning: String,
    calls: Vec<ToolCall>,
    finish: Option<String>,
    usage: Usage,
    timings: Timings,
    lp_sum: f64,
    lp_min: f64,
    lp_n: u32,
    lp_tail: std::collections::VecDeque<f64>,
}

impl Accumulator {
    /// Apply one SSE `data:` payload. Returns an error if the engine reported one.
    fn apply(&mut self, v: &Value, sink: &Option<UnboundedSender<Delta>>) -> Result<()> {
        if let Some(err) = v.get("error") {
            let msg = err.get("message").and_then(Value::as_str).unwrap_or("unknown engine error");
            return Err(classify_engine_message(msg));
        }
        if let Some(u) = v.get("usage").filter(|u| u.is_object()) {
            self.usage.prompt_tokens = u["prompt_tokens"].as_u64().unwrap_or(0) as u32;
            self.usage.completion_tokens = u["completion_tokens"].as_u64().unwrap_or(0) as u32;
        }
        if let Some(t) = v.get("timings").filter(|t| t.is_object()) {
            self.timings = Timings {
                prompt_ms: t["prompt_ms"].as_f64().unwrap_or(0.0),
                gen_ms: t["predicted_ms"].as_f64().unwrap_or(0.0),
                prompt_tps: t["prompt_per_second"].as_f64().unwrap_or(0.0),
                gen_tps: t["predicted_per_second"].as_f64().unwrap_or(0.0),
            };
            self.usage.cached_tokens = t["cache_n"].as_u64().unwrap_or(0) as u32;
        }
        let Some(choice) = v.get("choices").and_then(|c| c.get(0)) else { return Ok(()) };
        if let Some(f) = choice.get("finish_reason").and_then(Value::as_str) {
            self.finish = Some(f.to_string());
        }
        if let Some(items) = choice.get("logprobs").and_then(|l| l.get("content")).and_then(Value::as_array) {
            for it in items {
                if let Some(lp) = it.get("logprob").and_then(Value::as_f64) {
                    self.lp_sum += lp;
                    self.lp_min = if self.lp_n == 0 { lp } else { self.lp_min.min(lp) };
                    self.lp_n += 1;
                    if self.lp_tail.len() == Confidence::TAIL {
                        self.lp_tail.pop_front();
                    }
                    self.lp_tail.push_back(lp);
                }
            }
        }
        let Some(delta) = choice.get("delta") else { return Ok(()) };
        if let Some(t) = delta.get("reasoning_content").and_then(Value::as_str).filter(|t| !t.is_empty()) {
            self.reasoning.push_str(t);
            if let Some(s) = sink {
                let _ = s.send(Delta::Reasoning(t.to_string()));
            }
        }
        if let Some(t) = delta.get("content").and_then(Value::as_str).filter(|t| !t.is_empty()) {
            self.content.push_str(t);
            if let Some(s) = sink {
                let _ = s.send(Delta::Text(t.to_string()));
            }
        }
        if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
            for c in calls {
                let idx = c.get("index").and_then(Value::as_u64).unwrap_or(self.calls.len().saturating_sub(1) as u64) as usize;
                while self.calls.len() <= idx {
                    self.calls.push(ToolCall { id: String::new(), name: String::new(), arguments: String::new() });
                }
                let slot = &mut self.calls[idx];
                if let Some(id) = c.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    slot.id = id.to_string();
                }
                if let Some(f) = c.get("function") {
                    if let Some(n) = f.get("name").and_then(Value::as_str) {
                        slot.name.push_str(n);
                    }
                    if let Some(a) = f.get("arguments").and_then(Value::as_str) {
                        slot.arguments.push_str(a);
                    }
                }
            }
        }
        Ok(())
    }

    fn finish(mut self, cancelled: bool, wall_ms: u64) -> ChatOutcome {
        for (i, c) in self.calls.iter_mut().enumerate() {
            if c.id.is_empty() {
                c.id = format!("call_{i}");
            }
            if c.arguments.trim().is_empty() {
                c.arguments = "{}".to_string();
            }
        }
        self.calls.retain(|c| !c.name.is_empty());
        let finish = if cancelled {
            Finish::Cancelled
        } else {
            match self.finish.as_deref() {
                Some("length") => Finish::Length,
                Some("tool_calls") => Finish::ToolCalls,
                _ if !self.calls.is_empty() => Finish::ToolCalls,
                _ => Finish::Stop,
            }
        };
        let confidence = (self.lp_n > 0).then(|| Confidence {
            mean_logprob: self.lp_sum / self.lp_n as f64,
            min_logprob: self.lp_min,
            tail_logprob: self.lp_tail.iter().sum::<f64>() / self.lp_tail.len().max(1) as f64,
            tokens: self.lp_n,
        });
        ChatOutcome {
            content: self.content,
            reasoning: self.reasoning,
            tool_calls: self.calls,
            finish,
            usage: self.usage,
            timings: self.timings,
            confidence,
            wall_ms,
        }
    }
}

fn classify_engine_message(msg: &str) -> Error {
    let l = msg.to_ascii_lowercase();
    if l.contains("context") && (l.contains("exceed") || l.contains("too long") || l.contains("larger than")) {
        Error::Invalid(format!("the request does not fit in the model's context window ({msg})"))
    } else if looks_like_oom(msg) {
        Error::Memory(msg.to_string())
    } else {
        Error::Engine(msg.to_string())
    }
}

struct InFlight<'a>(&'a AtomicU32);
impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

#[async_trait]
impl Engine for LlamaServer {
    fn model_id(&self) -> &str {
        &self.cfg.model_id
    }

    fn context_tokens(&self) -> u32 {
        self.cfg.ctx
    }

    async fn chat(&self, req: ChatRequest, sink: Option<UnboundedSender<Delta>>, cancel: CancellationToken) -> Result<ChatOutcome> {
        if !self.is_alive() {
            return Err(self.death_error("before the request started"));
        }
        self.in_flight.fetch_add(1, Ordering::SeqCst);
        let _guard = InFlight(&self.in_flight);
        let started = Instant::now();
        let send = self.request(reqwest::Method::POST, "/v1/chat/completions").json(&Self::body(&req, self.cfg.reasoning, self.cfg.sampling)).send();
        let resp = tokio::select! {
            r = send => r,
            _ = cancel.cancelled() => return Ok(Accumulator::default().finish(true, started.elapsed().as_millis() as u64)),
            _ = self.stopped.notified() => return Err(self.death_error("during generation")),
        };
        let resp = match resp {
            Ok(r) => r,
            Err(e) => {
                tokio::time::sleep(Duration::from_millis(150)).await; // let the exit watcher run
                if !self.is_alive() {
                    return Err(self.death_error("during generation"));
                }
                return Err(Error::Engine(format!("request to the model engine failed: {e}")));
            }
        };
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            let msg = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
                .unwrap_or_else(|| format!("HTTP {status}: {}", crate::util::clip(&text, 200)));
            return Err(classify_engine_message(&msg));
        }

        let mut acc = Accumulator::default();
        let mut stream = resp.bytes_stream();
        let mut buf: Vec<u8> = Vec::new();
        let mut cancelled = false;
        'outer: loop {
            let chunk = tokio::select! {
                c = stream.next() => c,
                _ = cancel.cancelled() => { cancelled = true; break; }
            };
            let Some(chunk) = chunk else { break };
            let chunk = match chunk {
                Ok(c) => c,
                Err(e) => {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    if !self.is_alive() {
                        return Err(self.death_error("during generation"));
                    }
                    return Err(Error::Engine(format!("the reply stream broke: {e}")));
                }
            };
            buf.extend_from_slice(&chunk);
            while let Some(pos) = buf.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = buf.drain(..=pos).collect();
                let line = String::from_utf8_lossy(&line);
                let line = line.trim();
                let Some(data) = line.strip_prefix("data:") else { continue };
                let data = data.trim();
                if data == "[DONE]" {
                    break 'outer;
                }
                if let Ok(v) = serde_json::from_str::<Value>(data) {
                    acc.apply(&v, &sink)?;
                }
            }
        }
        // Dropping the stream closes the connection, which makes the engine stop generating.
        drop(stream);
        Ok(acc.finish(cancelled, started.elapsed().as_millis() as u64))
    }

    async fn count_tokens(&self, text: &str) -> Result<usize> {
        let resp = self
            .request(reqwest::Method::POST, "/tokenize")
            .json(&json!({"content": text}))
            .send()
            .await
            .map_err(|e| Error::Engine(e.to_string()))?;
        let v: Value = resp.json().await.map_err(|e| Error::Engine(e.to_string()))?;
        v["tokens"].as_array().map(|a| a.len()).ok_or_else(|| Error::Engine("tokenizer returned no tokens".into()))
    }

    async fn embed(&self, inputs: &[String]) -> Result<Vec<Vec<f32>>> {
        let resp = self
            .request(reqwest::Method::POST, "/v1/embeddings")
            .json(&json!({"input": inputs}))
            .send()
            .await
            .map_err(|e| Error::Engine(e.to_string()))?;
        if !resp.status().is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(Error::Engine(format!("embedding request failed: {}", crate::util::clip(&text, 200))));
        }
        let v: Value = resp.json().await.map_err(|e| Error::Engine(e.to_string()))?;
        let data = v["data"].as_array().ok_or_else(|| Error::Engine("embedding reply had no data".into()))?;
        let mut out = vec![Vec::new(); inputs.len()];
        for (i, item) in data.iter().enumerate() {
            let idx = item["index"].as_u64().map(|n| n as usize).unwrap_or(i);
            let emb: Vec<f32> = item["embedding"].as_array().map(|a| a.iter().filter_map(|x| x.as_f64().map(|f| f as f32)).collect()).unwrap_or_default();
            if idx < out.len() {
                out[idx] = emb;
            }
        }
        if out.iter().any(|e| e.is_empty()) {
            return Err(Error::Engine("embedding reply was incomplete".into()));
        }
        Ok(out)
    }

    fn rss_mb(&self) -> Option<u64> {
        if self.pid == 0 || !self.is_alive() {
            return None;
        }
        #[cfg(target_os = "linux")]
        {
            proc_status_kb(self.pid, &["VmRSS"]).map(|kb| kb >> 10)
        }
        #[cfg(not(target_os = "linux"))]
        {
            let pid = sysinfo::Pid::from_u32(self.pid);
            let mut sys = sysinfo::System::new().ok()?;
            sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
            sys.process(pid).map(|p| p.memory() >> 20)
        }
    }

    fn private_mb(&self) -> Option<u64> {
        if self.pid == 0 || !self.is_alive() {
            return None;
        }
        #[cfg(target_os = "linux")]
        {
            proc_status_kb(self.pid, &["RssAnon", "RssShmem"]).map(|kb| kb >> 10)
        }
        #[cfg(not(target_os = "linux"))]
        {
            self.rss_mb()
        }
    }

    fn mapped_mb(&self) -> Option<u64> {
        if self.cfg.repack || self.pid == 0 || !self.is_alive() {
            return None;
        }
        #[cfg(target_os = "linux")]
        {
            proc_status_kb(self.pid, &["RssFile"]).map(|kb| kb >> 10)
        }
        #[cfg(not(target_os = "linux"))]
        {
            // Without a split from the system, assume the whole file is resident and in use.
            std::fs::metadata(&self.cfg.model_path).ok().map(|m| m.len() >> 20)
        }
    }

    fn held_mb(&self) -> Option<u64> {
        #[cfg(target_os = "linux")]
        {
            self.private_mb().map(|p| p + self.mapped_mb().unwrap_or(0))
        }
        #[cfg(not(target_os = "linux"))]
        {
            // Resident memory already includes the mapped file there.
            self.rss_mb()
        }
    }

    fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    fn load_ms(&self) -> u64 {
        self.load_ms
    }

    async fn shutdown(&self) {
        if !self.is_alive() {
            return;
        }
        let waiter = self.stopped.notified();
        self.stop.notify_one();
        let _ = tokio::time::timeout(Duration::from_secs(6), waiter).await;
    }
}

impl LlamaServer {
    /// Number of requests currently being served.
    pub fn in_flight(&self) -> u32 {
        self.in_flight.load(Ordering::SeqCst)
    }
}

impl Drop for LlamaServer {
    fn drop(&mut self) {
        self.stop.notify_one();
    }
}


/// Sum of the named fields of /proc/<pid>/status, in KiB. `None` if any is missing.
#[cfg(target_os = "linux")]
fn proc_status_kb(pid: u32, fields: &[&str]) -> Option<u64> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    let mut total = 0u64;
    for field in fields {
        let line = status.lines().find(|l| l.split(':').next() == Some(*field))?;
        total += line.split_whitespace().nth(1)?.parse::<u64>().ok()?;
    }
    Some(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply_all(chunks: &[&str]) -> ChatOutcome {
        let mut acc = Accumulator::default();
        for c in chunks {
            acc.apply(&serde_json::from_str(c).unwrap(), &None).unwrap();
        }
        acc.finish(false, 5)
    }

    #[test]
    fn accumulates_text_reasoning_usage_and_logprobs() {
        let out = apply_all(&[
            r#"{"choices":[{"delta":{"reasoning_content":"think "}}]}"#,
            r#"{"choices":[{"delta":{"content":"Hel"},"logprobs":{"content":[{"token":"Hel","logprob":-0.5}]}}]}"#,
            r#"{"choices":[{"delta":{"content":"lo"},"logprobs":{"content":[{"token":"lo","logprob":-1.5}]}}]}"#,
            r#"{"choices":[{"delta":{},"finish_reason":"stop"}]}"#,
            r#"{"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":2},"timings":{"cache_n":8,"prompt_ms":10.0,"predicted_ms":100.0,"prompt_per_second":400.0,"predicted_per_second":20.0}}"#,
        ]);
        assert_eq!(out.content, "Hello");
        assert_eq!(out.reasoning, "think ");
        assert_eq!(out.finish, Finish::Stop);
        assert_eq!(out.usage, Usage { prompt_tokens: 12, completion_tokens: 2, cached_tokens: 8 });
        assert_eq!(out.timings.gen_tps, 20.0);
        let c = out.confidence.unwrap();
        assert_eq!(c.tokens, 2);
        assert!((c.mean_logprob + 1.0).abs() < 1e-9 && (c.min_logprob + 1.5).abs() < 1e-9);
    }

    #[test]
    fn accumulates_streamed_tool_calls() {
        let out = apply_all(&[
            r#"{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"abc","function":{"name":"read_file","arguments":"{\"pa"}}]}}]}"#,
            r#"{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\":\"a.py\"}"}}]}}]}"#,
            r#"{"choices":[{"delta":{"tool_calls":[{"index":1,"function":{"name":"list_dir"}}]}}]}"#,
            r#"{"choices":[{"delta":{},"finish_reason":"tool_calls"}]}"#,
        ]);
        assert_eq!(out.finish, Finish::ToolCalls);
        assert_eq!(out.tool_calls.len(), 2);
        assert_eq!(out.tool_calls[0], ToolCall { id: "abc".into(), name: "read_file".into(), arguments: "{\"path\":\"a.py\"}".into() });
        assert_eq!(out.tool_calls[1].arguments, "{}");
        assert_eq!(out.tool_calls[1].id, "call_1");
    }

    #[test]
    fn engine_errors_are_classified() {
        let mut acc = Accumulator::default();
        let e = acc.apply(&json!({"error": {"message": "the request exceeds the available context size"}}), &None).unwrap_err();
        assert!(matches!(e, Error::Invalid(_)));
        assert!(matches!(classify_engine_message("failed to allocate buffer"), Error::Memory(_)));
        assert!(matches!(classify_engine_message("something else"), Error::Engine(_)));
    }

    #[test]
    fn effort_models_get_an_effort_level_and_room_to_reason() {
        let mut req = ChatRequest::new(vec![ChatMessage::user("hi")]);
        req.max_tokens = 1000;
        let gpt = Sampling { temperature: 1.0, top_p: 1.0, top_k: 0, presence_penalty: 0.0 };
        let b = LlamaServer::body(&req, ReasoningControl::Effort, Some(gpt));
        assert_eq!(b["chat_template_kwargs"], json!({"reasoning_effort": "low", "model_identity": MODEL_IDENTITY}));
        assert_eq!(b["max_tokens"], json!(1000 + EFFORT_FLOOR_TOKENS));
        assert_eq!(b["temperature"], json!(1.0));
        assert_eq!(b["top_k"], json!(0));
        req.thinking = Thinking::On { budget_tokens: 1536 };
        let b = LlamaServer::body(&req, ReasoningControl::Effort, None);
        assert_eq!(b["chat_template_kwargs"], json!({"reasoning_effort": "medium", "model_identity": MODEL_IDENTITY}));
        assert!(!MODEL_IDENTITY.contains("ChatGPT"));
        assert_eq!(b["max_tokens"], json!(1000));
        assert!(b.get("reasoning_budget_tokens").is_none());
        assert!((b["temperature"].as_f64().unwrap() - 0.3).abs() < 1e-6);
        assert_eq!(ReasoningControl::effort(8000), "high");
        // A hybrid model keeps the on/off switch.
        let b = LlamaServer::body(&req, ReasoningControl::Toggle, None);
        assert_eq!(b["chat_template_kwargs"], json!({"enable_thinking": true}));
    }

    #[test]
    fn request_body_carries_thinking_tools_and_schema() {
        let mut req = ChatRequest::new(vec![ChatMessage::user("hi"), ChatMessage::assistant_calls("", vec![ToolCall { id: "1".into(), name: "calc".into(), arguments: "{}".into() }]), ChatMessage::tool("1", "4")]);
        req.thinking = Thinking::On { budget_tokens: 256 };
        req.tools.push(super::super::ToolSpec { name: "calc".into(), description: "d".into(), parameters: json!({"type": "object"}) });
        req.json_schema = Some(json!({"type": "object"}));
        req.logprobs = true;
        let b = LlamaServer::body(&req, ReasoningControl::Toggle, None);
        assert_eq!(b["chat_template_kwargs"]["enable_thinking"], json!(true));
        assert_eq!(b["reasoning_budget_tokens"], json!(256));
        assert_eq!(b["tools"][0]["function"]["name"], json!("calc"));
        assert_eq!(b["messages"][1]["tool_calls"][0]["function"]["name"], json!("calc"));
        assert_eq!(b["messages"][2]["tool_call_id"], json!("1"));
        assert_eq!(b["response_format"]["type"], json!("json_schema"));
        // The engine refuses log-probabilities together with tools on a streamed reply, so
        // they are only asked for when no tools are offered.
        assert!(b.get("logprobs").is_none() && b.get("top_logprobs").is_none());
        req.tools.clear();
        let b = LlamaServer::body(&req, ReasoningControl::Toggle, None);
        assert_eq!((b["logprobs"].clone(), b["top_logprobs"].clone()), (json!(true), json!(1)));
    }
}
