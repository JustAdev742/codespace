//! Measures the checks that need no model on the coding development set (`eval/tasks/dev.json`):
//! the smoke check (quoted calls, with what their sentences say about errors, and for a bug
//! report the original code) and the tests and examples a request states in call form. Every
//! task's reference solution must pass them (a failure there is a false alarm); its known-wrong
//! versions (mutants, or the buggy code of a bug report) should not.
//!
//! Runs only when WAYSTONE_DEVSET points at `eval/tasks/dev.json`, and is skipped otherwise.

use waystone_core::assay::code::{self, CodeRunner};
use waystone_core::sandbox::Sandbox;

#[tokio::test(flavor = "multi_thread")]
async fn measure_request_checks_on_the_dev_set() {
    let Some(devset) = std::env::var_os("WAYSTONE_DEVSET") else {
        eprintln!("SKIPPED: set WAYSTONE_DEVSET to measure");
        return;
    };
    let runner = CodeRunner::new(Sandbox::detect(&[]));
    if let Some(why) = runner.python_unavailable() {
        eprintln!("SKIPPED: {why}");
        return;
    }
    let tasks: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(devset).unwrap()).unwrap();
    let (mut false_alarms, mut refs, mut caught, mut wrong_total, mut with_calls, mut with_tests) = (0, 0, 0, 0, 0, 0);
    for t in tasks["tasks"].as_array().unwrap() {
        let id = t["id"].as_str().unwrap();
        let request = t["messages"].as_array().unwrap().iter().rev().find(|m| m["role"] == "user").unwrap()["content"].as_str().unwrap();
        let debug = t["kind"] == "debug";
        let hints = code::prompt_hints(request);
        let material = code::test_material(request, !debug);
        let original = if debug { code::request_code(request) } else { None };
        with_calls += !hints.quoted.is_empty() as usize;
        with_tests += !material.is_empty() as usize;
        // What the product concludes about one program: does a check fail it?
        let fails = |src: String| {
            let (hints, material, original) = (&hints, &material, &original);
            let runner = &runner;
            async move {
                let smoke = runner.python_check(&src, hints, original.as_deref()).await.expect("smoke check runs");
                if !smoke.passed {
                    return Some(format!("smoke: {}", smoke.output.lines().last().unwrap_or("")));
                }
                let tests = runner.python_user_tests(&src, material).await.expect("stated tests run");
                tests.filter(|r| r.failures > 0).map(|r| format!("stated tests: {}", r.failed.first().cloned().unwrap_or_default()))
            }
        };
        refs += 1;
        let on_ref = fails(t["reference"].as_str().unwrap().to_string()).await;
        if on_ref.is_some() {
            false_alarms += 1;
        }
        let wrong: Vec<String> = if debug {
            vec![t["buggy"].as_str().unwrap().to_string()]
        } else {
            t["mutants"].as_array().map(|m| m.iter().filter_map(|x| x["code"].as_str().or(x.as_str()).map(str::to_string)).collect()).unwrap_or_default()
        };
        let mut hits = 0;
        for w in &wrong {
            wrong_total += 1;
            if fails(w.clone()).await.is_some() {
                hits += 1;
                caught += 1;
            }
        }
        println!(
            "{id:14} calls {} tests {}  reference {}  wrong caught {hits}/{}",
            hints.quoted.len(),
            if material.is_empty() { 0 } else { material.blocks.len() + material.spans.len() + material.expectations.len() },
            on_ref.map(|why| format!("FALSE ALARM ({why})")).unwrap_or_else(|| "passes".into()),
            wrong.len()
        );
    }
    println!("\nchecks without a model: false alarm on {false_alarms} of {refs} references; caught {caught} of {wrong_total} wrong versions; {with_calls} requests quote calls, {with_tests} state tests");
    assert_eq!(false_alarms, 0, "a check failed a reference solution");
}
