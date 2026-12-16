//! Integration tests against a real model.
//!
//! These run only when both variables are set, and are skipped (loudly) otherwise:
//!   WAYSTONE_LLAMA_SERVER  path to the llama-server binary
//!   WAYSTONE_TEST_MODEL    path to a small chat GGUF (the project uses Qwen3.5-0.8B Q4_K_M)

use std::path::PathBuf;
use std::time::Duration;
use waystone_core::Error;
use waystone_core::engine::llama_server::{LlamaServer, LlamaServerConfig};
use waystone_core::engine::{CancellationToken, ChatMessage, ChatRequest, Delta, Engine, Finish, Thinking, ToolSpec};

fn config() -> Option<LlamaServerConfig> {
    let bin = std::env::var_os("WAYSTONE_LLAMA_SERVER").map(PathBuf::from)?;
    let model = std::env::var_os("WAYSTONE_TEST_MODEL").map(PathBuf::from)?;
    let mut cfg = LlamaServerConfig::new(bin, model, "test-model");
    cfg.ctx = 4096;
    cfg.threads = 2;
    cfg.cache_ram_mb = 64;
    Some(cfg)
}

macro_rules! real_or_skip {
    () => {
        match config() {
            Some(c) => c,
            None => {
                eprintln!("SKIPPED: set WAYSTONE_LLAMA_SERVER and WAYSTONE_TEST_MODEL to run real-model tests");
                return;
            }
        }
    };
}

#[tokio::test(flavor = "multi_thread")]
async fn streams_a_real_answer_and_reports_usage() {
    let engine = LlamaServer::spawn(real_or_skip!()).await.expect("engine starts");
    assert!(engine.is_alive());
    assert!(engine.load_ms() > 0);
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let mut req = ChatRequest::new(vec![ChatMessage::user("What is the capital of France? Answer with one word.")]);
    req.max_tokens = 16;
    req.logprobs = true;
    req.seed = Some(7);
    let out = engine.chat(req, Some(tx), CancellationToken::new()).await.expect("chat works");
    let mut streamed = String::new();
    while let Ok(d) = rx.try_recv() {
        if let Delta::Text(t) = d {
            streamed.push_str(&t);
        }
    }
    assert_eq!(streamed, out.content, "streamed fragments must add up to the final text");
    assert!(out.content.to_lowercase().contains("paris"), "got {:?}", out.content);
    assert!(out.usage.prompt_tokens > 5 && out.usage.completion_tokens >= 1);
    assert!(out.timings.gen_tps > 0.0);
    let c = out.confidence.expect("log-probabilities were requested");
    assert!(c.mean_logprob <= 0.0 && c.tokens >= 1);
    assert!(engine.rss_mb().unwrap_or(0) > 100);
    assert!(engine.count_tokens("hello world").await.unwrap() >= 2);
    engine.shutdown().await;
    assert!(!engine.is_alive());
}

#[tokio::test(flavor = "multi_thread")]
async fn cancels_generation_and_keeps_working() {
    let engine = LlamaServer::spawn(real_or_skip!()).await.expect("engine starts");
    let cancel = CancellationToken::new();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let mut req = ChatRequest::new(vec![ChatMessage::user("Count from 1 to 400, one number per line.")]);
    req.max_tokens = 1500;
    let c2 = cancel.clone();
    let stopper = tokio::spawn(async move {
        let mut seen = 0;
        while let Some(d) = rx.recv().await {
            if matches!(d, Delta::Text(_)) {
                seen += 1;
                if seen == 5 {
                    c2.cancel();
                }
            }
        }
    });
    let started = std::time::Instant::now();
    let out = engine.chat(req, Some(tx), cancel).await.expect("cancel is not an error");
    stopper.await.unwrap();
    assert_eq!(out.finish, Finish::Cancelled);
    assert!(!out.content.is_empty());
    assert!(started.elapsed() < Duration::from_secs(40), "cancel must stop generation early");
    // The engine must still serve the next request.
    let mut req = ChatRequest::new(vec![ChatMessage::user("Reply with the single word: ready")]);
    req.max_tokens = 8;
    let out = engine.chat(req, None, CancellationToken::new()).await.unwrap();
    assert_eq!(out.finish, Finish::Stop);
    engine.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn tool_calls_json_schema_and_thinking_work() {
    let engine = LlamaServer::spawn(real_or_skip!()).await.expect("engine starts");
    // Tool call
    let mut req = ChatRequest::new(vec![ChatMessage::user("What is the weather in Oslo right now?")]);
    req.max_tokens = 96;
    req.tools.push(ToolSpec {
        name: "get_weather".into(),
        description: "Get the current weather for a city".into(),
        parameters: serde_json::json!({"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}),
    });
    let out = engine.chat(req, None, CancellationToken::new()).await.unwrap();
    assert_eq!(out.finish, Finish::ToolCalls, "content: {:?}", out.content);
    assert_eq!(out.tool_calls[0].name, "get_weather");
    let args: serde_json::Value = serde_json::from_str(&out.tool_calls[0].arguments).expect("arguments are JSON");
    assert_eq!(args["city"].as_str().map(str::to_lowercase).as_deref(), Some("oslo"));

    // Schema-constrained output is always valid JSON of the requested shape.
    let mut req = ChatRequest::new(vec![ChatMessage::user("Extract the person: 'Ada Lovelace was 36.'")]);
    req.max_tokens = 64;
    req.json_schema = Some(serde_json::json!({"type": "object", "properties": {"name": {"type": "string"}, "age": {"type": "integer"}}, "required": ["name", "age"], "additionalProperties": false}));
    let out = engine.chat(req, None, CancellationToken::new()).await.unwrap();
    let v: serde_json::Value = serde_json::from_str(&out.content).expect("constrained output parses");
    assert!(v["name"].is_string() && v["age"].is_i64(), "{v}");

    // Thinking is separated from the answer and bounded by the budget.
    let mut req = ChatRequest::new(vec![ChatMessage::user("What is 17 + 26? Reply with just the number.")]);
    req.max_tokens = 400;
    req.thinking = Thinking::On { budget_tokens: 128 };
    let out = engine.chat(req, None, CancellationToken::new()).await.unwrap();
    assert!(!out.reasoning.is_empty(), "thinking text should be reported separately");
    assert!(out.content.contains("43"), "answer {:?}", out.content);
    engine.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_killed_worker_is_reported_as_out_of_memory_not_a_hang() {
    let engine = LlamaServer::spawn(real_or_skip!()).await.expect("engine starts");
    let cancel = CancellationToken::new();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let mut req = ChatRequest::new(vec![ChatMessage::user("Write a long story about a lighthouse.")]);
    req.max_tokens = 2000;
    let e2 = engine.clone();
    let chat = tokio::spawn(async move { e2.chat(req, Some(tx), cancel).await });
    // Wait for generation to start, then kill the worker the way an OS low-memory killer would.
    let _ = tokio::time::timeout(Duration::from_secs(60), rx.recv()).await;
    let pid = find_worker_pid().expect("worker pid");
    unsafe { libc_kill(pid) };
    let res = tokio::time::timeout(Duration::from_secs(20), chat).await.expect("chat must return, not hang").unwrap();
    match res {
        Err(Error::Memory(_)) => {}
        other => panic!("expected a memory error, got {other:?}"),
    }
    assert!(!engine.is_alive());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_model_that_cannot_be_loaded_fails_cleanly() {
    let mut cfg = real_or_skip!();
    // Far too little address space for the model: the engine must fail to start and say why.
    cfg.memory_limit_mb = Some(300);
    cfg.startup_timeout = Duration::from_secs(60);
    let started = std::time::Instant::now();
    let err = LlamaServer::spawn(cfg).await.err().expect("must not start");
    assert!(started.elapsed() < Duration::from_secs(60));
    assert!(matches!(err, Error::Memory(_) | Error::Engine(_)), "{err:?}");
    eprintln!("low-memory start failed as expected: {err}");

    let mut missing = real_or_skip!();
    missing.model_path = PathBuf::from("/nonexistent/model.gguf");
    assert!(matches!(LlamaServer::spawn(missing).await.err(), Some(Error::NotFound(_))));
}

// --- helpers (Linux only: the tests that need them are Linux tests) ---

fn find_worker_pid() -> Option<i32> {
    let me = std::process::id().to_string();
    for e in std::fs::read_dir("/proc").ok()?.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let Ok(pid) = name.parse::<i32>() else { continue };
        let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
        let comm = std::fs::read_to_string(format!("/proc/{pid}/comm")).unwrap_or_default();
        // field 4 of /proc/<pid>/stat is the parent pid
        let ppid = stat.rsplit(')').next().and_then(|r| r.split_whitespace().nth(1)).unwrap_or("");
        if ppid == me && comm.trim().starts_with("llama-server") {
            return Some(pid);
        }
    }
    None
}

unsafe fn libc_kill(pid: i32) {
    unsafe extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    unsafe { kill(pid, 9) };
}
