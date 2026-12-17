//! Measures the "tests written from the request" check on the coding development set
//! (`eval/tasks/dev.json`): a real model writes tests from each request alone, exactly as the
//! product does, and the tests are run against the task's reference solution (a failure there
//! is a false alarm) and against its known-wrong versions (a failure there is a catch).
//!
//! Runs only when these are set, and is skipped otherwise:
//!   WAYSTONE_LLAMA_SERVER  path to the llama-server binary
//!   WAYSTONE_TEST_MODEL    path to the GGUF that writes the tests
//!   WAYSTONE_DEVSET        path to eval/tasks/dev.json
//!   WAYSTONE_PROBE_OUT     where to write the per-task JSON (optional)

use std::path::PathBuf;
use waystone_core::assay::code::{self, CodeRunner};
use waystone_core::assay::probe;
use waystone_core::engine::llama_server::{LlamaServer, LlamaServerConfig};
use waystone_core::engine::{CancellationToken, ChatMessage, ChatRequest, Engine, Sampling, Thinking};
use waystone_core::sandbox::Sandbox;

/// What the check would conclude about one program: `None` when it would not run (the tests
/// did not load or none was valid), else whether it fails the program.
fn verdict(run: &probe::ProbeRun) -> Option<bool> {
    if !run.loaded() || run.valid() == 0 {
        return None;
    }
    Some(run.firm_failures() > 0 || run.disagreements() > 0)
}

/// The same for firm failures only: the ones that send code back for repair.
fn firm(run: &probe::ProbeRun) -> Option<bool> {
    if !run.loaded() || run.valid() == 0 {
        return None;
    }
    Some(run.firm_failures() > 0)
}

#[tokio::test(flavor = "multi_thread")]
async fn measure_probes_on_the_dev_set() {
    let (Some(bin), Some(model), Some(devset)) =
        (std::env::var_os("WAYSTONE_LLAMA_SERVER"), std::env::var_os("WAYSTONE_TEST_MODEL"), std::env::var_os("WAYSTONE_DEVSET"))
    else {
        eprintln!("SKIPPED: set WAYSTONE_LLAMA_SERVER, WAYSTONE_TEST_MODEL and WAYSTONE_DEVSET to measure");
        return;
    };
    let runner = CodeRunner::new(Sandbox::detect(&[]));
    if let Some(why) = runner.python_unavailable() {
        eprintln!("SKIPPED: {why}");
        return;
    }
    let mut cfg = LlamaServerConfig::new(PathBuf::from(bin), PathBuf::from(model), "probe-writer");
    cfg.ctx = 8192;
    cfg.threads = 4;
    let engine = LlamaServer::spawn(cfg).await.expect("engine starts");
    let tasks: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(devset).unwrap()).unwrap();
    let mut rows = Vec::new();
    let (mut caught, mut wrong_seen, mut false_alarms, mut refs_seen, mut silent) = (0, 0, 0, 0, 0);
    let (mut firm_caught, mut firm_false_alarms, mut grounded_units) = (0, 0, 0);
    for t in tasks["tasks"].as_array().unwrap() {
        let id = t["id"].as_str().unwrap();
        let request = t["messages"].as_array().unwrap().iter().rev().find(|m| m["role"] == "user").unwrap()["content"].as_str().unwrap();
        let hints = code::prompt_hints(request);
        let (system, user) = probe::writer_prompt(request, &hints.names);
        let mut req = ChatRequest::new(vec![ChatMessage::system(system), ChatMessage::user(user)]);
        req.max_tokens = 700;
        req.sampling = Sampling::PRECISE;
        req.thinking = Thinking::Off;
        req.seed = Some(11);
        let started = std::time::Instant::now();
        let reply = engine.chat(req, None, CancellationToken::new()).await.expect("chat works");
        let tests = probe::parse_reply(&reply.content);
        let units = probe::count_units(&tests);
        let mut row = serde_json::json!({"id": id, "kind": t["kind"], "units": units, "seconds": started.elapsed().as_secs_f64(), "tokens": reply.usage.completion_tokens});
        if units < 2 {
            // The product needs at least two tests to run the check.
            silent += 1;
            row["note"] = "too few tests".into();
            println!("{id:16} too few tests ({units})");
            rows.push(row);
            continue;
        }
        let reference = t["reference"].as_str().unwrap();
        // The product compares a fix with the code the bug report quotes.
        let original = (t["kind"] == "debug").then(|| code::request_code(request)).flatten();
        let context = code::ProbeContext { request, original: original.as_deref() };
        let on_ref = runner.python_probes(reference, &tests, context).await.expect("probes run");
        let ref_verdict = verdict(&on_ref);
        if let Some(fails) = ref_verdict {
            refs_seen += 1;
            if fails {
                false_alarms += 1;
            }
        }
        let ref_firm = firm(&on_ref);
        if ref_firm == Some(true) {
            firm_false_alarms += 1;
        }
        grounded_units += on_ref.results.iter().filter(|o| o.grounded || o.input_grounded).count();
        let wrong: Vec<String> = match t["kind"].as_str() {
            Some("debug") => vec![t["buggy"].as_str().unwrap().to_string()],
            _ => t["mutants"].as_array().map(|m| m.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default(),
        };
        let mut outcomes = Vec::new();
        let mut firm_outcomes = Vec::new();
        for w in &wrong {
            let run = runner.python_probes(w, &tests, context).await.expect("probes run");
            let v = verdict(&run);
            if v.is_some() {
                wrong_seen += 1;
            }
            if v == Some(true) {
                caught += 1;
            }
            if firm(&run) == Some(true) {
                firm_caught += 1;
            }
            outcomes.push(serde_json::json!(v));
            firm_outcomes.push(serde_json::json!(firm(&run)));
        }
        println!(
            "{id:16} {units:2} tests  reference {}  wrong versions caught {}/{}",
            match ref_verdict { None => "no verdict", Some(true) => "FALSE ALARM", Some(false) => "passes" },
            outcomes.iter().filter(|o| o.as_bool() == Some(true)).count(),
            wrong.len()
        );
        row["reference"] = serde_json::json!(ref_verdict);
        row["reference_firm"] = serde_json::json!(ref_firm);
        row["wrong_firm"] = firm_outcomes.into();
        row["grounded"] = serde_json::json!(on_ref.results.iter().map(|o| (o.grounded, o.input_grounded)).collect::<Vec<_>>());
        row["reference_crashes"] = on_ref.crashes().into();
        row["reference_disagreements"] = on_ref.disagreements().into();
        row["wrong"] = outcomes.into();
        row["tests"] = tests.into();
        rows.push(row);
    }
    engine.shutdown().await;
    println!(
        "\nprobes: catch {caught} of {wrong_seen} wrong versions with a verdict; false alarm on {false_alarms} of {refs_seen} references; {silent} tasks with too few tests"
    );
    println!("firm failures only: catch {firm_caught}; false alarm on {firm_false_alarms} references; {grounded_units} grounded tests on the references");
    if let Some(out) = std::env::var_os("WAYSTONE_PROBE_OUT") {
        std::fs::write(out, serde_json::to_string_pretty(&serde_json::json!({"rows": rows, "caught": caught, "wrong_seen": wrong_seen, "false_alarms": false_alarms, "refs_seen": refs_seen, "silent": silent, "firm_caught": firm_caught, "firm_false_alarms": firm_false_alarms, "grounded_units": grounded_units})).unwrap()).unwrap();
    }
}
