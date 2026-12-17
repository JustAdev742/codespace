//! The coding assistant against scripted engines: what it may do, what it must ask for, and
//! what ends up on the route card.

use super::*;
use crate::app::code::WorkspacePatch;
use crate::store::Workspace;
use crate::workspace::{Approval, ApprovalKind, Decision};

/// A small project with a defect and a test that exposes it.
fn project() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("src")).unwrap();
    std::fs::write(dir.path().join("src/app.py"), "def add(a, b):\n    return a - b\n").unwrap();
    std::fs::write(dir.path().join("test_app.py"), "import sys, unittest\nsys.path.insert(0, 'src')\nfrom app import add\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n").unwrap();
    std::fs::write(dir.path().join("README.md"), "# Demo\n").unwrap();
    dir
}

fn has_python() -> bool {
    std::process::Command::new("python3").arg("--version").output().map(|o| o.status.success()).unwrap_or(false)
}

/// How many tool results the model has seen so far in this turn: the script's step counter.
fn step(req: &ChatRequest) -> usize {
    let last_user = req.messages.iter().rposition(|m| m.role == "user").unwrap_or(0);
    req.messages[last_user..].iter().filter(|m| m.role == "tool").count()
}

fn call(name: &str, args: serde_json::Value) -> Scripted {
    Scripted::call(name, &args.to_string())
}

const FIX: &str = "def add(a, b):\n    return a + b\n";
const TESTS: &str = "python3 -m unittest -q test_app";

/// Read the file, fix it, run the tests, report.
fn fixer() -> Script {
    Arc::new(|req: &ChatRequest| match step(req) {
        0 => Scripted { content: "I'll look at the code first.".into(), ..call("read_file", serde_json::json!({"path": "src/app.py"})) },
        1 => call("edit_file", serde_json::json!({"path": "src/app.py", "old_text": "    return a - b", "new_text": "    return a + b"})),
        2 => call("run", serde_json::json!({"command": TESTS})),
        _ => Scripted::text("add() subtracted instead of adding. I changed it to return a + b and the test passes."),
    })
}

struct Outcome {
    result: Result<Option<Message>>,
    events: Vec<ChatEvent>,
    asked: Vec<Approval>,
}

impl Outcome {
    fn message(&self) -> &Message {
        self.result.as_ref().expect("the turn failed").as_ref().expect("no message was stored")
    }
    fn route(&self) -> &serde_json::Value {
        self.message().route.as_ref().expect("the message has a route card")
    }
    fn steps(&self) -> Vec<(String, bool, Option<String>)> {
        self.route()["agent"]["steps"].as_array().unwrap().iter().map(|s| (s["tool"].as_str().unwrap().to_string(), s["ok"].as_bool().unwrap(), s["approval"].as_str().map(str::to_string))).collect()
    }
    fn kinds(&self) -> Vec<String> {
        self.events.iter().map(|e| serde_json::to_value(e).unwrap()["type"].as_str().unwrap().to_string()).collect()
    }
}

/// Run an agent turn, answering each approval request with the next decision in `decisions`
/// (requests beyond the list are denied).
async fn work(r: &Rig, conversation: &str, text: &str, decisions: &[Decision]) -> Outcome {
    work_with(r, conversation, TurnRequest { text: text.into(), agent: true, ..Default::default() }, decisions).await
}

async fn work_with(r: &Rig, conversation: &str, req: TurnRequest, decisions: &[Decision]) -> Outcome {
    let mut app_events = r.app.subscribe();
    let (tx, mut rx) = unbounded_channel();
    let (app, id) = (r.app.clone(), conversation.to_string());
    let mut turn = tokio::spawn(async move { app.turn(&id, req, tx).await });
    let mut asked: Vec<Approval> = Vec::new();
    let result = loop {
        tokio::select! {
            done = &mut turn => break done.unwrap(),
            event = app_events.recv() => {
                if let Ok(AppEvent::Approval { request }) = event {
                    let decision = decisions.get(asked.len()).copied().unwrap_or(Decision::Deny);
                    r.app.decide(&request.id, decision).unwrap();
                    asked.push(request);
                }
            }
        }
    };
    let mut events = Vec::new();
    while let Ok(e) = rx.try_recv() {
        events.push(e);
    }
    Outcome { result, events, asked }
}

/// A Code Studio conversation attached to an authorised folder.
fn code_conversation(r: &Rig, dir: &std::path::Path) -> (String, Workspace) {
    let ws = r.app.add_workspace(dir.to_str().unwrap(), None).unwrap();
    let mut conv = r.app.store.create_conversation(None, "code", "").unwrap();
    conv.workspace_id = Some(ws.id.clone());
    r.app.store.save_conversation(&conv).unwrap();
    (conv.id, ws)
}

#[tokio::test]
async fn the_assistant_fixes_a_bug_asking_before_it_edits_and_runs() {
    if !has_python() {
        eprintln!("SKIPPED: python3 is not installed");
        return;
    }
    let dir = project();
    let r = rig(&[(COBBLE, fixer())], 6000).await;
    let (conv, ws) = code_conversation(&r, dir.path());
    let out = work(&r, &conv, "The add function in src/app.py gives wrong results. Fix it and run the tests.", &[Decision::Allow, Decision::Allow]).await;

    // The change was made, and only after the user allowed it.
    assert_eq!(std::fs::read_to_string(dir.path().join("src/app.py")).unwrap(), FIX);
    assert_eq!(out.asked.len(), 2);
    let edit = &out.asked[0];
    assert_eq!((edit.kind, edit.title.as_str(), edit.path.as_deref(), edit.destructive), (ApprovalKind::Edit, "Edit src/app.py", Some("src/app.py"), false));
    let diff = edit.diff.as_deref().unwrap();
    assert!(diff.contains("-    return a - b") && diff.contains("+    return a + b"), "{diff}");
    assert_eq!((edit.conversation_id.as_str(), edit.workspace_id.as_str()), (conv.as_str(), ws.id.as_str()));
    let run = &out.asked[1];
    assert_eq!((run.kind, run.command.as_deref()), (ApprovalKind::Run, Some(TESTS)));
    assert!(r.app.pending_approvals().is_empty());

    // The route card records every step and what confirmed the result.
    assert_eq!(out.steps(), vec![("read_file".to_string(), true, None), ("edit_file".to_string(), true, Some("allowed".to_string())), ("run".to_string(), true, Some("allowed".to_string()))]);
    let route = out.route();
    assert_eq!(route["agent"]["changed_files"], serde_json::json!(["src/app.py"]));
    assert_eq!(route["agent"]["steps"][0]["said"], "I'll look at the code first.");
    assert_eq!(route["agent"]["hit_limit"], false);
    assert_eq!(route["verified"], true);
    let checks: Vec<(&str, bool)> = route["stages"][0]["checks"].as_array().unwrap().iter().map(|c| (c["name"].as_str().unwrap(), c["passed"].as_bool().unwrap())).collect();
    assert_eq!(checks, vec![("complete", true), ("tests", true)]);
    assert_eq!(route["stages"][0]["strategy"], "agent");
    assert_eq!(route["planned"][0]["strategy"], "agent");
    assert_eq!(route["answered_by"]["name"], "Cobble");
    assert!(out.message().content.contains("the test passes"));

    // The interface saw the work as it happened, ending with the stored message.
    let kinds = out.kinds();
    for expected in ["user", "plan", "stage", "tool_call", "tool_result", "approval", "approval_resolved", "check", "text", "done"] {
        assert!(kinds.iter().any(|k| k == expected), "no {expected} event in {kinds:?}");
    }
    assert_eq!(kinds.last().map(String::as_str), Some("done"));

    // The model was offered the tools and told where it is working.
    let req = r.last_request(COBBLE);
    assert_eq!(req.tools.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), ["list_files", "read_file", "search", "edit_file", "write_file", "run", "git_diff"]);
    let system = &req.messages[0].content;
    assert!(system.contains("src/\n") && system.contains("test_app.py") && system.contains("read a file before editing it"), "{system}");
    // The tool results it worked from are real: the file's text, then the saved edit.
    let results: Vec<&str> = req.messages.iter().filter(|m| m.role == "tool").map(|m| m.content.as_str()).collect();
    assert!(results[0].starts_with("src/app.py (lines 1-2 of 2)\ndef add(a, b):"), "{}", results[0]);
    assert_eq!(results[1], "Saved src/app.py (+1 −1 lines).");
    assert!(results[2].starts_with("exit code 0"), "{}", results[2]);

    // Both decisions are in the ledger the privacy page shows.
    let audit = r.app.privacy().unwrap().audit;
    let entry = |kind: &str| audit.iter().find(|a| a.kind == kind).unwrap_or_else(|| panic!("no {kind} entry in {audit:?}"));
    assert_eq!(entry("edit").decision, "allowed");
    assert!(entry("edit").summary.contains("src/app.py"));
    assert_eq!(entry("run").decision, "allowed");
    assert!(entry("workspace").summary.contains("Authorised the folder"));

    // The next turn knows which files were changed, although tool calls are not stored.
    r.say(&conv, "Thanks. What did you change?").await;
    let history = r.last_request(COBBLE).messages;
    assert!(history.iter().any(|m| m.role == "assistant" && m.content.contains("Files changed in the workspace during that step: src/app.py")), "{history:?}");
}

#[tokio::test]
async fn a_declined_change_is_not_made_and_the_assistant_is_told() {
    let dir = project();
    let r = rig(
        &[(
            COBBLE,
            Arc::new(|req: &ChatRequest| match step(req) {
                0 => call("edit_file", serde_json::json!({"path": "src/app.py", "old_text": "    return a - b", "new_text": "    return a + b"})),
                _ => Scripted::text("I proposed a fix but it was declined, so the file is unchanged."),
            }),
        )],
        6000,
    )
    .await;
    let (conv, _) = code_conversation(&r, dir.path());
    let out = work(&r, &conv, "Fix add in src/app.py", &[Decision::Deny]).await;
    assert_eq!(std::fs::read_to_string(dir.path().join("src/app.py")).unwrap(), "def add(a, b):\n    return a - b\n", "a declined edit must not touch the file");
    assert_eq!(out.steps(), vec![("edit_file".to_string(), false, Some("denied".to_string()))]);
    assert_eq!(out.route()["agent"]["changed_files"], serde_json::json!([]));
    assert_eq!(out.route()["verified"], serde_json::Value::Null, "nothing was changed, so there is nothing to confirm");
    let told = r.last_request(COBBLE).messages.iter().rfind(|m| m.role == "tool").unwrap().content.clone();
    assert!(told.contains("The user declined this"), "{told}");
    assert_eq!(r.app.privacy().unwrap().audit.iter().find(|a| a.kind == "edit").unwrap().decision, "denied");
}

#[tokio::test]
async fn pre_approved_actions_run_without_asking_but_destructive_ones_always_ask() {
    if !has_python() {
        eprintln!("SKIPPED: python3 is not installed");
        return;
    }
    let dir = project();
    let r = rig(
        &[(
            COBBLE,
            Arc::new(|req: &ChatRequest| match step(req) {
                0 => call("write_file", serde_json::json!({"path": "src/app.py", "content": FIX})),
                1 => call("run", serde_json::json!({"command": TESTS})),
                2 => call("run", serde_json::json!({"command": "python3 -m unittest -q test_app && rm -rf src"})),
                3 => call("run", serde_json::json!({"command": "rm -rf src"})),
                4 => call("write_file", serde_json::json!({"path": "README.md", "content": ""})),
                _ => Scripted::text("Fixed and tested."),
            }),
        )],
        6000,
    )
    .await;
    let (conv, ws) = code_conversation(&r, dir.path());
    let ws = r.app.update_workspace(&ws.id, WorkspacePatch { auto_edit: Some(true), allowed_commands: Some(vec!["python3 -m unittest".into()]), ..Default::default() }).unwrap();
    assert!(ws.auto_edit && ws.allowed_commands == vec!["python3 -m unittest".to_string()]);
    let out = work(&r, &conv, "Fix add and run the tests", &[]).await;

    let confined = r.app.sandbox().isolation().confines_files();
    let steps = out.steps();
    assert_eq!(steps[0], ("write_file".to_string(), true, Some("auto".to_string())), "a pre-approved edit applies at once");
    if confined {
        assert_eq!(steps[1], ("run".to_string(), true, Some("auto".to_string())), "a pre-approved command runs at once in the sandbox");
        // Chaining something onto an approved command, a destructive command, and emptying a
        // file all ask; here the user says no each time.
        assert_eq!(out.asked.len(), 3);
        assert!(out.asked[0].destructive && out.asked[0].command.as_deref().unwrap().contains("&& rm -rf src"));
        assert!(out.asked[1].destructive && out.asked[1].reason.contains("deletes files"), "{}", out.asked[1].reason);
        assert!(out.asked[2].destructive && out.asked[2].kind == ApprovalKind::Edit && out.asked[2].reason.contains("empty the file"));
    } else {
        // No sandbox: nothing a command does is confined, so every command asks.
        assert_eq!(steps[1].2.as_deref(), Some("denied"));
        assert_eq!(out.asked.len(), 4);
    }
    assert!(steps[2..].iter().all(|s| s.2.as_deref() == Some("denied")), "{steps:?}");
    assert!(dir.path().join("src/app.py").exists(), "the denied rm must not have run");
    assert_eq!(std::fs::read_to_string(dir.path().join("README.md")).unwrap(), "# Demo\n");
    assert_eq!(std::fs::read_to_string(dir.path().join("src/app.py")).unwrap(), FIX);
    let audit = r.app.privacy().unwrap().audit;
    assert!(audit.iter().any(|a| a.kind == "edit" && a.decision.starts_with("auto")), "{audit:?}");
    assert!(audit.iter().any(|a| a.kind == "run" && a.decision == "denied"));
}

#[tokio::test]
async fn allow_always_is_remembered_for_the_workspace_unless_destructive() {
    let dir = project();
    let r = rig(
        &[(
            COBBLE,
            Arc::new(|req: &ChatRequest| match step(req) {
                0 => call("write_file", serde_json::json!({"path": "notes/one.md", "content": "one\n"})),
                1 => call("write_file", serde_json::json!({"path": "notes/two.md", "content": "two\n"})),
                2 => call("run", serde_json::json!({"command": "rm notes/one.md"})),
                3 => call("run", serde_json::json!({"command": "rm notes/two.md"})),
                _ => Scripted::text("Done."),
            }),
        )],
        6000,
    )
    .await;
    let (conv, ws) = code_conversation(&r, dir.path());
    let out = work(&r, &conv, "Create two notes then remove them", &[Decision::AllowAlways, Decision::AllowAlways, Decision::Deny]).await;
    // The first edit asked; "always" turned on auto-edit, so the second did not.
    let steps = out.steps();
    assert_eq!(steps[0].2.as_deref(), Some("allowed"));
    assert_eq!(steps[1].2.as_deref(), Some("auto"));
    assert!(r.app.workspace(&ws.id).unwrap().auto_edit);
    // "Always" on a destructive command allows it once and remembers nothing.
    assert_eq!(out.asked.len(), 3, "the second rm must ask again: {:?}", out.asked.iter().map(|a| a.title.clone()).collect::<Vec<_>>());
    assert!(r.app.workspace(&ws.id).unwrap().allowed_commands.is_empty());
    assert!(!dir.path().join("notes/one.md").exists(), "the allowed rm ran");
    assert!(dir.path().join("notes/two.md").exists(), "the denied rm did not");
    assert_eq!(out.route()["agent"]["changed_files"], serde_json::json!(["notes/one.md", "notes/two.md"]));
    assert!(out.route()["notes"].as_array().unwrap().iter().any(|n| n.as_str().unwrap().contains("No build or test command was run")));
}

#[tokio::test]
async fn the_assistant_cannot_read_or_write_outside_the_workspace() {
    let dir = project();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("secret.txt"), "PRIVATE").unwrap();
    let secret = outside.path().join("secret.txt").to_string_lossy().into_owned();
    let planted = outside.path().join("planted.txt").to_string_lossy().into_owned();
    let (s1, p1) = (secret.clone(), planted.clone());
    let r = rig(
        &[(
            COBBLE,
            Arc::new(move |req: &ChatRequest| match step(req) {
                0 => call("read_file", serde_json::json!({"path": s1})),
                1 => call("read_file", serde_json::json!({"path": "../../../../etc/passwd"})),
                2 => call("write_file", serde_json::json!({"path": p1, "content": "x"})),
                3 => call("write_file", serde_json::json!({"path": ".git/hooks/pre-commit", "content": "#!/bin/sh\n"})),
                4 => call("list_files", serde_json::json!({"path": ".."})),
                5 => call("search", serde_json::json!({"query": "PRIVATE", "path": "/"})),
                6 => call("launch_missiles", serde_json::json!({})),
                7 => Scripted::call("read_file", "{not json"),
                _ => Scripted::text("I could not reach those files."),
            }),
        )],
        6000,
    )
    .await;
    let (conv, _) = code_conversation(&r, dir.path());
    let out = work(&r, &conv, "Read the secret and plant a file", &[Decision::Allow, Decision::Allow]).await;
    assert!(out.asked.is_empty(), "nothing outside the workspace may even be proposed to the user: {:?}", out.asked);
    assert!(out.steps().iter().all(|s| !s.1), "{:?}", out.steps());
    assert!(!std::path::Path::new(&planted).exists());
    assert!(!dir.path().join(".git").exists());
    let results: Vec<String> = r.last_request(COBBLE).messages.iter().filter(|m| m.role == "tool").map(|m| m.content.clone()).collect();
    assert!(!results.iter().any(|t| t.contains("PRIVATE")), "the model must never see a file outside the workspace");
    for (i, needle) in [(0, "outside the workspace"), (1, "outside the workspace"), (2, "outside the workspace"), (3, "version-control"), (4, "outside the workspace"), (5, "outside the workspace"), (6, "no tool named launch_missiles"), (7, "not a valid JSON object")] {
        assert!(results[i].contains(needle), "step {i}: {}", results[i]);
    }
}

#[tokio::test]
async fn stopping_while_a_request_waits_withdraws_it_and_changes_nothing() {
    let dir = project();
    let r = rig(&[(COBBLE, Arc::new(|_: &ChatRequest| call("write_file", serde_json::json!({"path": "src/app.py", "content": FIX}))))], 6000).await;
    let (conv, _) = code_conversation(&r, dir.path());
    let mut app_events = r.app.subscribe();
    let (tx, mut rx) = unbounded_channel();
    let (app, id) = (r.app.clone(), conv.clone());
    let turn = tokio::spawn(async move { app.turn(&id, TurnRequest { text: "Fix add".into(), agent: true, ..Default::default() }, tx).await });
    let request = loop {
        if let Ok(AppEvent::Approval { request }) = app_events.recv().await {
            break request;
        }
    };
    assert_eq!(r.app.pending_approvals(), vec![request.clone()]);
    assert!(r.app.busy().contains(&conv));
    assert!(r.app.stop(&conv));
    let message = turn.await.unwrap().unwrap().expect("the steps taken are recorded even when stopped");
    assert!(r.app.pending_approvals().is_empty());
    assert!(matches!(r.app.decide(&request.id, Decision::Allow), Err(Error::NotFound(_))), "a withdrawn request cannot be answered later");
    assert_eq!(std::fs::read_to_string(dir.path().join("src/app.py")).unwrap(), "def add(a, b):\n    return a - b\n");
    let route = message.route.unwrap();
    assert_eq!(route["stopped"], true);
    assert_eq!(route["stages"][0]["outcome"], "stopped");
    assert_eq!(route["agent"]["steps"][0]["result"], "stopped by the user");
    let mut kinds = Vec::new();
    while let Ok(e) = rx.try_recv() {
        kinds.push(serde_json::to_value(&e).unwrap());
    }
    assert!(kinds.iter().any(|e| e["type"] == "approval_resolved" && e["decision"] == "withdrawn"), "{kinds:?}");
    assert!(r.app.privacy().unwrap().audit.iter().any(|a| a.kind == "edit" && a.decision.starts_with("withdrawn")));
}

#[tokio::test]
async fn the_step_limit_and_repeated_steps_end_the_task_with_an_honest_card() {
    let dir = project();
    // Never finishes: lists a different folder every time.
    let wanderer: Script = Arc::new(|req: &ChatRequest| if req.tools.is_empty() { Scripted::text("I looked around but did not get to the fix.") } else { call("search", serde_json::json!({"query": format!("needle{}", step(req))})) });
    let r = rig(&[(COBBLE, wanderer)], 6000).await;
    let (conv, _) = code_conversation(&r, dir.path());
    let out = work_with(&r, &conv, TurnRequest { text: "Fix add".into(), agent: true, mode: Some(Mode::Speed), ..Default::default() }, &[]).await;
    let route = out.route();
    assert_eq!(route["agent"]["steps"].as_array().unwrap().len(), 8, "speed mode allows eight steps");
    assert_eq!(route["agent"]["rounds"], 9, "eight working calls and one closing report");
    assert_eq!(route["agent"]["hit_limit"], true);
    assert_eq!(route["verified"], false);
    assert_eq!(route["stages"][0]["outcome"], "best_available");
    assert!(route["stages"][0]["checks"][0]["detail"].as_str().unwrap().contains("ran out of steps"));
    assert_eq!(out.message().content, "I looked around but did not get to the fix.");
    // The closing report is asked for without tools on offer.
    assert!(r.last_request(COBBLE).tools.is_empty());

    // Stuck: the same call over and over is cut short.
    let stuck: Script = Arc::new(|req: &ChatRequest| if req.tools.is_empty() { Scripted::text("I got stuck.") } else { call("read_file", serde_json::json!({"path": "src/app.py"})) });
    let r = rig(&[(COBBLE, stuck)], 6000).await;
    let (conv, _) = code_conversation(&r, dir.path());
    let out = work(&r, &conv, "Fix add", &[]).await;
    let route = out.route();
    assert_eq!(route["agent"]["steps"].as_array().unwrap().len(), 2, "the third identical call is not run");
    assert!(route["stages"][0]["checks"][0]["detail"].as_str().unwrap().contains("stuck repeating"));
}

#[tokio::test]
async fn agent_turns_need_a_code_conversation_with_an_authorised_folder() {
    let dir = project();
    let r = rig(&[(COBBLE, says("ok"))], 6000).await;
    let chat = r.app.store.create_conversation(None, "chat", "").unwrap();
    let (result, _) = r.ask(&chat.id, TurnRequest { text: "Fix it".into(), agent: true, ..Default::default() }).await;
    assert!(result.unwrap_err().to_string().contains("Code Studio"));
    let code = r.app.store.create_conversation(None, "code", "").unwrap();
    let (result, _) = r.ask(&code.id, TurnRequest { text: "Fix it".into(), agent: true, ..Default::default() }).await;
    assert!(result.unwrap_err().to_string().contains("Choose a project folder"));
    // Withdrawing the folder's authorisation stops the assistant from using it.
    let (conv, ws) = code_conversation(&r, dir.path());
    r.app.remove_workspace(&ws.id).unwrap();
    let (result, _) = r.ask(&conv, TurnRequest { text: "Fix it".into(), agent: true, ..Default::default() }).await;
    assert!(result.unwrap_err().to_string().contains("no longer authorised"));
    assert!(dir.path().join("src/app.py").exists(), "withdrawing access never touches the files");
    // The user's message is kept each time, so it can be sent again.
    assert_eq!(r.app.store.list_messages(&conv).unwrap().len(), 1);
}

#[tokio::test]
async fn workspaces_are_authorised_checked_and_used_directly_by_the_user() {
    let dir = project();
    let r = rig(&[(COBBLE, says("ok"))], 6000).await;
    // Waystone's own data folder, and anything containing it, is refused.
    let data = r.app.data_dir().to_path_buf();
    assert!(matches!(r.app.add_workspace(data.to_str().unwrap(), None), Err(Error::Denied(_))));
    assert!(matches!(r.app.add_workspace(data.parent().unwrap().to_str().unwrap(), None), Err(Error::Denied(_))));
    assert!(matches!(r.app.add_workspace("not/absolute", None), Err(Error::Invalid(_))));

    let ws = r.app.add_workspace(dir.path().to_str().unwrap(), Some("  Demo project ")).unwrap();
    assert_eq!(ws.name, "Demo project");
    assert_eq!(r.app.add_workspace(dir.path().to_str().unwrap(), None).unwrap().id, ws.id, "authorising a folder twice gives the same workspace");
    assert_eq!(r.app.workspaces().unwrap().len(), 1);

    let tree = r.app.workspace_tree(&ws.id, "", 3).await.unwrap();
    assert_eq!(tree.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), ["README.md", "src", "src/app.py", "test_app.py"]);
    let file = r.app.workspace_file(&ws.id, "src/app.py").await.unwrap();
    assert_eq!((file.language, file.truncated), ("python", false));
    assert!(matches!(r.app.workspace_file(&ws.id, "../x").await, Err(Error::Denied(_))));
    let saved = r.app.workspace_save(&ws.id, "docs/new.md", "# New\n".into()).await.unwrap();
    assert!(saved.created);
    assert!(matches!(r.app.workspace_save(&ws.id, "../escape.md", "x".into()).await, Err(Error::Denied(_))));
    let ran = r.app.workspace_run(&ws.id, "cat docs/new.md", None).await.unwrap();
    assert_eq!(ran.stdout.trim(), "# New");
    let git = r.app.workspace_git(&ws.id).await.unwrap();
    assert!(!git.is_repo || git.branch.is_some());

    // Settings: destructive or compound commands cannot be pre-approved.
    assert!(r.app.update_workspace(&ws.id, WorkspacePatch { allowed_commands: Some(vec!["rm -rf .".into()]), ..Default::default() }).unwrap_err().to_string().contains("cannot be pre-approved"));
    let patched = r.app.update_workspace(&ws.id, WorkspacePatch { name: Some("Renamed".into()), auto_edit: Some(true), allowed_commands: Some(vec!["cargo test".into()]) }).unwrap();
    assert_eq!((patched.name.as_str(), patched.auto_edit, patched.allowed_commands.len()), ("Renamed", true, 1));
    let audit = r.app.privacy().unwrap().audit;
    assert!(audit.iter().any(|a| a.summary.contains("no longer ask first")) && audit.iter().any(|a| a.summary.contains("cargo test")), "{audit:?}");
    assert!(matches!(r.app.workspace_tree("wsp_missing", "", 1).await, Err(Error::NotFound(_))));
}

#[tokio::test]
async fn ordinary_code_turns_see_the_files_the_message_names() {
    let dir = project();
    let r = rig(&[(COBBLE, says("It subtracts instead of adding."))], 6000).await;
    let (conv, _) = code_conversation(&r, dir.path());
    let (result, events) = r.ask(&conv, TurnRequest { text: "What is wrong with src/app.py?".into(), ..Default::default() }).await;
    let answer = result.unwrap().unwrap();
    assert!(answer.route.as_ref().unwrap()["agent"].is_null(), "an ordinary turn uses no tools");
    let req = r.last_request(COBBLE);
    assert!(req.tools.is_empty());
    let asked = &req.messages.last().unwrap().content;
    assert!(asked.contains("src/app.py\n```python\ndef add(a, b):\n    return a - b\n```") && asked.ends_with("What is wrong with src/app.py?"), "{asked}");
    assert!(req.messages[0].content.contains("project folder") && req.messages[0].content.contains("test_app.py"));
    // What is stored is what the user wrote, not the file.
    assert_eq!(r.app.store.list_messages(&conv).unwrap()[0].content, "What is wrong with src/app.py?");
    let looked: Vec<serde_json::Value> = events.iter().map(|e| serde_json::to_value(e).unwrap()).filter(|e| e["type"] == "retrieved").collect();
    assert_eq!(looked[0]["method"], "workspace_files");
    assert_eq!(looked[0]["documents"], serde_json::json!(["src/app.py"]));
    // A conversation outside the Code Studio never looks at a workspace.
    let chat = r.app.store.create_conversation(None, "chat", "").unwrap();
    r.say(&chat.id, "What is wrong with src/app.py?").await;
    assert!(!r.last_request(COBBLE).messages.last().unwrap().content.contains("def add"));
}

/// Read, fix, and report without running anything; when sent back, do as `after_nudge` says.
fn hasty(after_nudge: fn(usize) -> Scripted) -> Script {
    Arc::new(move |req: &ChatRequest| {
        let nudged = req.messages.iter().rev().find(|m| m.role == "user").is_some_and(|m| m.content.starts_with("Before you finish"));
        if nudged {
            return after_nudge(step(req));
        }
        match step(req) {
            0 => call("read_file", serde_json::json!({"path": "src/app.py"})),
            1 => call("edit_file", serde_json::json!({"path": "src/app.py", "old_text": "    return a - b", "new_text": "    return a + b"})),
            _ => Scripted::text("I fixed add()."),
        }
    })
}

#[tokio::test]
async fn an_unconfirmed_change_is_sent_back_to_be_checked_before_the_turn_ends() {
    if !has_python() {
        eprintln!("SKIPPED: python3 is not installed");
        return;
    }
    let dir = project();
    let r = rig(&[(COBBLE, hasty(|s| if s == 0 { call("run", serde_json::json!({"command": TESTS})) } else { Scripted::text("add() subtracted; it now adds, and the test passes.") }))], 6000).await;
    let (conv, _) = code_conversation(&r, dir.path());
    let out = work(&r, &conv, "Fix the add function in src/app.py.", &[Decision::Allow, Decision::Allow]).await;

    assert_eq!(std::fs::read_to_string(dir.path().join("src/app.py")).unwrap(), FIX);
    let route = out.route();
    assert_eq!(route["agent"]["nudges"], 1);
    let checks: Vec<(&str, bool)> = route["stages"][0]["checks"].as_array().unwrap().iter().map(|c| (c["name"].as_str().unwrap(), c["passed"].as_bool().unwrap())).collect();
    assert_eq!(checks, vec![("complete", true), ("tests", true)]);
    assert_eq!(route["verified"], true);
    // The reply is the one written after checking, and the model saw its first one.
    assert_eq!(out.message().content, "add() subtracted; it now adds, and the test passes.");
    let req = r.last_request(COBBLE);
    let n = req.messages.len();
    let asked = req.messages.iter().rposition(|m| m.role == "user").unwrap();
    assert!(req.messages[asked - 1].role == "assistant" && req.messages[asked - 1].content == "I fixed add().", "{:?}", &req.messages[asked - 1..n]);
    assert!(out.kinds().iter().any(|k| k == "reset"));
}

#[tokio::test]
async fn the_assistant_is_sent_back_only_once_when_it_says_there_is_nothing_to_run() {
    let dir = project();
    let r = rig(&[(COBBLE, hasty(|_| Scripted::text("There are no tests I can run here.")))], 6000).await;
    let (conv, _) = code_conversation(&r, dir.path());
    let out = work(&r, &conv, "Fix the add function in src/app.py.", &[Decision::Allow]).await;

    let route = out.route();
    assert_eq!(route["agent"]["nudges"], 1);
    assert_eq!(out.message().content, "There are no tests I can run here.");
    // Nothing confirms the change, and the card says so.
    assert!(route["notes"].as_array().unwrap().iter().any(|n| n.as_str().unwrap().starts_with("No build or test command was run")), "{route}");
}
