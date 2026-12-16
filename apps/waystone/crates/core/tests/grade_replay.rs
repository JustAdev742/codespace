//! Cross-implementation check for the graders.
//!
//! `eval/results/*.jsonl` holds real model replies together with the verdict the Python
//! reference graders gave them. This test replays every stored reply through the Rust graders
//! and requires the same verdict, so the on-device calibration and the published evaluation
//! judge answers identically.

use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use waystone_core::assay::code::CodeRunner;
use waystone_core::assay::grade::{self, Response};
use waystone_core::sandbox::Sandbox;

fn eval_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../eval")
}

#[tokio::test]
async fn rust_graders_agree_with_the_python_reference() {
    let tasks_path = eval_dir().join("tasks/trail.json");
    let Ok(raw) = std::fs::read_to_string(&tasks_path) else {
        eprintln!("SKIPPED: {} not found", tasks_path.display());
        return;
    };
    let doc: Value = serde_json::from_str(&raw).unwrap();
    let tasks: HashMap<String, Value> = doc["tasks"].as_array().unwrap().iter().map(|t| (t["id"].as_str().unwrap().to_string(), t["grader"].clone())).collect();

    let runner = CodeRunner::new(Sandbox::detect(&[]));
    let can_run = runner.python_unavailable().is_none();
    let mut files: Vec<PathBuf> = std::fs::read_dir(eval_dir().join("results")).map(|d| d.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "jsonl")).collect()).unwrap_or_default();
    files.sort();
    if files.is_empty() {
        eprintln!("SKIPPED: no stored results to replay");
        return;
    }

    let (mut compared, mut skipped) = (0usize, 0usize);
    let mut mismatches = Vec::new();
    for file in &files {
        let label = file.file_stem().unwrap().to_string_lossy().to_string();
        for line in std::fs::read_to_string(file).unwrap().lines().filter(|l| !l.trim().is_empty()) {
            let rec: Value = serde_json::from_str(line).unwrap();
            let id = rec["id"].as_str().unwrap();
            let Some(spec) = tasks.get(id) else {
                skipped += 1;
                continue;
            };
            if grade::needs_runner(spec) && !can_run {
                skipped += 1;
                continue;
            }
            let response: Response = serde_json::from_value(serde_json::json!({
                "content": rec["content"].as_str().unwrap_or(""),
                "tool_calls": rec.get("tool_calls").cloned().unwrap_or(Value::Array(vec![])),
            }))
            .unwrap();
            let verdict = grade::grade(&response, spec, Some(&runner)).await.unwrap_or_else(|e| panic!("{label}/{id}: {e}"));
            compared += 1;
            let expected = rec["pass"].as_bool().unwrap();
            if verdict.passed != expected {
                mismatches.push(format!("{label}/{id}: python={expected} ({}) rust={} ({})", rec["info"].as_str().unwrap_or(""), verdict.passed, verdict.info));
            }
        }
    }
    eprintln!("replayed {compared} stored replies from {} result files ({skipped} skipped)", files.len());
    assert!(mismatches.is_empty(), "{} verdicts differ:\n{}", mismatches.len(), mismatches.join("\n"));
    assert!(compared > 0);
}
