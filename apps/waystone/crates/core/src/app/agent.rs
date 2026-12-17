//! The coding assistant: one model working through a task in a workspace, with tools.
//!
//! An agent turn is a loop. The model is shown the task and a small set of tools; it looks
//! around (list, read, search), changes files and runs commands, and reports back when it is
//! done. Three things keep that loop in hand:
//!
//! * **Authority.** Reads stay inside the workspace. Every change and every command goes
//!   through [`App::ask`] unless the user pre-approved it for this workspace, and anything
//!   that could destroy work asks regardless. A refusal is reported to the model as a result,
//!   so it can carry on another way.
//! * **Limits.** A fixed number of model calls per turn, capped tool output, a guard against
//!   repeating the same step, and a transcript that is shortened (oldest tool output first)
//!   before it outgrows the model's context window.
//! * **Evidence.** The route card records every step and every decision. An agent turn counts
//!   as verified only when a build or test command it ran after its last change succeeded.

use super::App;
use super::chat::Planned;
use crate::assay::Check;
use crate::context::{self, Parts};
use crate::engine::{ChatMessage, ChatRequest, Finish, Sampling, Thinking, ToolCall, ToolSpec};
use crate::error::{Error, Result};
use crate::route::{self, AgentStep, AgentTrace, Answered, ClassifyInput, Difficulty, Mode, RouteCard, Rung, Stage, StageOutcome, Strategy, TaskKind};
use crate::store::{Conversation, MemoryItem, Workspace};
use crate::turn::{Models, TurnEvent};
use crate::util::{clip, estimate_tokens, new_id};
use crate::workspace::{self, Approval, ApprovalKind, Decision};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tokio::sync::mpsc::UnboundedSender;
use tokio_util::sync::CancellationToken;

/// What an agent turn needs from the conversation it runs in.
pub(crate) struct AgentInput<'a> {
    pub conv: &'a Conversation,
    pub workspace: Workspace,
    pub text: &'a str,
    pub history: &'a [ChatMessage],
    pub previous_kind: Option<TaskKind>,
    pub mode: Mode,
    pub pinned: Option<&'a str>,
    pub instructions: &'a str,
    pub memory: &'a [MemoryItem],
    pub date: &'a str,
}

pub(crate) struct AgentOutput {
    pub content: String,
    pub reasoning: String,
    pub card: RouteCard,
}

/// The tools offered to the model. Few, with plain names: small models choose better from a
/// short list.
pub fn agent_tools() -> Vec<ToolSpec> {
    let tool = |name: &str, description: &str, properties: Value, required: &[&str]| ToolSpec { name: name.into(), description: description.into(), parameters: json!({"type": "object", "properties": properties, "required": required}) };
    vec![
        tool("list_files", "List the files and folders in the workspace, or in one of its folders.", json!({"path": {"type": "string", "description": "Folder to list, relative to the workspace. Leave out for the top folder."}}), &[]),
        tool(
            "read_file",
            "Read a text file from the workspace. A long file comes in parts; pass start_line to read further.",
            json!({"path": {"type": "string", "description": "File path relative to the workspace"}, "start_line": {"type": "integer", "description": "First line to read (1 is the top of the file)"}}),
            &["path"],
        ),
        tool("search", "Find lines that contain a piece of text anywhere in the workspace's files. Not case-sensitive.", json!({"query": {"type": "string", "description": "The text to look for"}, "path": {"type": "string", "description": "Only search this folder"}}), &["query"]),
        tool(
            "edit_file",
            "Change part of a file: replace old_text with new_text. old_text must be copied exactly from the file (a few whole lines) and match one place only. Read the file first.",
            json!({"path": {"type": "string", "description": "File path relative to the workspace"}, "old_text": {"type": "string", "description": "The exact lines to replace"}, "new_text": {"type": "string", "description": "What to put in their place"}}),
            &["path", "old_text", "new_text"],
        ),
        tool("write_file", "Create a new file, or replace a whole file, with the given content.", json!({"path": {"type": "string", "description": "File path relative to the workspace"}, "content": {"type": "string", "description": "The complete content of the file"}}), &["path", "content"]),
        tool("run", "Run a shell command in the workspace folder, for example the project's tests or build. There is no network access.", json!({"command": {"type": "string", "description": "The command line, for example: python -m pytest -q"}}), &["command"]),
        tool("git_diff", "Show the workspace's uncommitted changes: git status and the diff.", json!({}), &[]),
    ]
}

fn arg<'a>(args: &'a Value, names: &[&str]) -> Option<&'a str> {
    names.iter().find_map(|n| args.get(n).and_then(|v| v.as_str()))
}

fn arg_number(args: &Value, names: &[&str]) -> Option<usize> {
    names.iter().find_map(|n| args.get(n).and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())))).map(|n| n as usize)
}

const PATH_KEYS: &[&str] = &["path", "file", "file_path", "filename", "filepath"];

/// A short line saying what the assistant is doing, shown while the tool runs.
fn describe_call(name: &str, args: &Value) -> String {
    let path = arg(args, PATH_KEYS).unwrap_or("");
    match name {
        "list_files" if path.is_empty() || path == "." => "Looking at the files in the workspace".into(),
        "list_files" => format!("Looking at the files in {path}"),
        "read_file" => format!("Reading {path}"),
        "search" => format!("Searching for \"{}\"", clip(arg(args, &["query", "pattern", "text"]).unwrap_or(""), 40)),
        "edit_file" => format!("Editing {path}"),
        "write_file" => format!("Writing {path}"),
        "run" => format!("Running {}", clip(arg(args, &["command", "cmd"]).unwrap_or(""), 60)),
        "git_diff" => "Checking the uncommitted changes".into(),
        other => format!("Using {other}"),
    }
}

fn tokens_of(messages: &[ChatMessage]) -> usize {
    messages.iter().map(|m| estimate_tokens(&m.content) + m.tool_calls.iter().map(|c| estimate_tokens(&c.arguments) + 12).sum::<usize>() + 6).sum()
}

/// Keep the transcript inside the model's window. Old tool output goes first (the model has
/// already acted on it), then the bodies of old file-writing calls. The task, the model's own
/// messages and the two most recent tool results are never touched. Returns true when
/// something was shortened.
fn shrink(messages: &mut [ChatMessage], base_len: usize, budget: usize) -> bool {
    if tokens_of(messages) <= budget {
        return false;
    }
    let target = budget * 7 / 10;
    let results: Vec<usize> = (base_len..messages.len()).filter(|i| messages[*i].role == "tool").collect();
    let keep_from = results.len().saturating_sub(2);
    for &i in &results[..keep_from] {
        if tokens_of(messages) <= target {
            return true;
        }
        if messages[i].content.chars().count() > 200 {
            let head = clip(messages[i].content.lines().next().unwrap_or(""), 120);
            messages[i].content = format!("{head}\n[the rest of this output was dropped to save space; use the tool again if you need it]");
        }
    }
    let last_assistant = messages.iter().rposition(|m| m.role == "assistant");
    for i in base_len..messages.len() {
        if tokens_of(messages) <= target {
            break;
        }
        if Some(i) == last_assistant {
            continue;
        }
        for call in messages[i].tool_calls.iter_mut().filter(|c| c.arguments.len() > 300) {
            call.arguments = match serde_json::from_str::<Value>(&call.arguments) {
                Ok(Value::Object(mut map)) => {
                    for value in map.values_mut() {
                        if value.as_str().is_some_and(|s| s.len() > 120) {
                            *value = Value::String("[dropped to save space]".into());
                        }
                    }
                    Value::Object(map).to_string()
                }
                _ => "{}".to_string(),
            };
        }
    }
    true
}

/// The result of one tool use, as told to the model and recorded on the route card.
struct Used {
    text: String,
    ok: bool,
    approval: Option<&'static str>,
    /// The turn was stopped while this tool was waiting or running.
    stop: bool,
}

impl Used {
    fn ok(text: impl Into<String>) -> Used {
        Used { text: text.into(), ok: true, approval: None, stop: false }
    }
    fn failed(text: impl Into<String>) -> Used {
        Used { text: text.into(), ok: false, approval: None, stop: false }
    }
    fn error(e: Error) -> Used {
        Used::failed(format!("error: {e}"))
    }
    fn stopped() -> Used {
        Used { text: "stopped by the user".into(), ok: false, approval: None, stop: true }
    }
}

struct Agent<'a> {
    app: &'a App,
    conversation_id: &'a str,
    workspace_id: String,
    root: PathBuf,
    events: &'a UnboundedSender<TurnEvent>,
    cancel: &'a CancellationToken,
    trace: AgentTrace,
    /// Changes applied so far.
    edits: usize,
    /// The last build or test command run: (command, succeeded, exit code, edits applied before it).
    last_check: Option<(String, bool, Option<i32>, usize)>,
    /// Longest tool result passed back to the model, in characters.
    result_chars: usize,
    command_timeout: Duration,
    /// The user declined a command: the assistant is not sent back to run one.
    declined_run: bool,
    /// Reasons it was sent back to check its change: (the last check failed, edits made then).
    nudged: Vec<(bool, usize)>,
}

/// At most this many times per turn is the assistant sent back to check its change.
const MAX_NUDGES: u32 = 2;

/// Evaluation switch: `WAYSTONE_EXPERIMENT_NO_FINISH_CHECK=1` turns the finish check off, so
/// its effect can be measured with the same build and everything else unchanged.
fn finish_check_enabled() -> bool {
    std::env::var("WAYSTONE_EXPERIMENT_NO_FINISH_CHECK").map_or(true, |v| v.is_empty() || v == "0")
}

/// What to say when the assistant wants to finish but nothing confirms its change: it
/// changed files and ran no build or test since, or the last one failed. None when the
/// change is confirmed, nothing was changed, the user declined running commands, or the
/// same reason was already given for the same state.
fn unchecked_ask(edits: usize, declined_run: bool, last_check: Option<&(String, bool, Option<i32>, usize)>, nudged: &[(bool, usize)]) -> Option<(bool, String)> {
    if edits == 0 || declined_run {
        return None;
    }
    let (failed, ask) = match last_check {
        Some((_, true, _, edits_before)) if *edits_before == edits => return None,
        Some((command, false, _, edits_before)) if *edits_before == edits => (
            true,
            format!(
                "Before you finish: the last check you ran after your change, `{}`, failed. Fix the cause and run it again. \
                 Then reply with your full summary: what you changed and what you checked. If it cannot pass, say why.",
                clip(command, 120)
            ),
        ),
        _ => (
            false,
            "Before you finish: you changed files, but nothing has been run since your last change to show that it works. \
             If the project has tests or a build, run them now with the run tool and fix anything that fails. \
             Then reply with your full summary: what you changed and what you checked. If there is nothing to run, repeat your summary and say so."
                .to_string(),
        ),
    };
    if nudged.contains(&(failed, edits)) {
        return None;
    }
    Some((failed, ask))
}

impl Agent<'_> {
    fn emit(&self, event: TurnEvent) {
        let _ = self.events.send(event);
    }

    fn workspace(&self) -> Result<Workspace> {
        self.app.store.get_workspace(&self.workspace_id)
    }

    /// Ask the user about a change or a command, record the answer and say how to proceed.
    async fn approve(&self, request: Approval, summary: &str) -> std::result::Result<&'static str, Used> {
        self.emit(TurnEvent::Approval { request: Box::new(request.clone()) });
        let kind = if request.kind == ApprovalKind::Edit { "edit" } else { "run" };
        let id = request.id.clone();
        match self.app.ask(request, self.cancel).await {
            None => {
                self.emit(TurnEvent::ApprovalResolved { id, decision: "withdrawn".into() });
                let _ = self.app.store.log_audit(kind, summary, "withdrawn: the task was stopped before you answered");
                Err(Used::stopped())
            }
            Some(Decision::Deny) => {
                self.emit(TurnEvent::ApprovalResolved { id, decision: "deny".into() });
                let _ = self.app.store.log_audit(kind, summary, "denied");
                Err(Used { text: "The user declined this. Do not try it again. Carry on without it, or finish and say what you would need.".into(), ok: false, approval: Some("denied"), stop: false })
            }
            Some(decision) => {
                let word = if decision == Decision::AllowAlways { "allow_always" } else { "allow" };
                self.emit(TurnEvent::ApprovalResolved { id, decision: word.into() });
                let _ = self.app.store.log_audit(kind, summary, if decision == Decision::AllowAlways { "allowed, and remembered for this workspace" } else { "allowed" });
                Ok("allowed")
            }
        }
    }

    async fn list_files(&self, args: &Value) -> Used {
        let root = self.root.clone();
        let path = arg(args, &["path", "folder", "dir", "directory"]).unwrap_or("").to_string();
        let listed = tokio::task::spawn_blocking(move || workspace::tree(&root, &path, 3, 120)).await;
        match listed {
            Ok(Ok(tree)) if tree.entries.is_empty() => Used::ok("(this folder is empty)"),
            Ok(Ok(tree)) => {
                let mut out: String = tree.entries.iter().map(|e| if e.dir { format!("{}/\n", e.path) } else { format!("{}\n", e.path) }).collect();
                if tree.truncated {
                    out.push_str("[more entries exist: list a subfolder to see them]\n");
                }
                Used::ok(out)
            }
            Ok(Err(e)) => Used::error(e),
            Err(e) => Used::error(Error::other(e)),
        }
    }

    async fn read_file(&self, args: &Value) -> Used {
        let Some(path) = arg(args, PATH_KEYS).map(str::to_string) else {
            return Used::failed("error: give the file's path, for example {\"path\": \"src/app.py\"}");
        };
        let root = self.root.clone();
        let shown = path.clone();
        let read = tokio::task::spawn_blocking(move || workspace::read_text(&root, &path, workspace::MAX_FILE_BYTES)).await;
        let file = match read {
            Ok(Ok(f)) => f,
            Ok(Err(e)) => return Used::error(e),
            Err(e) => return Used::error(Error::other(e)),
        };
        let lines: Vec<&str> = file.text.lines().collect();
        let total = lines.len();
        let start = arg_number(args, &["start_line", "start", "offset", "line"]).unwrap_or(1).max(1);
        if total == 0 {
            return Used::ok(format!("{shown} is empty."));
        }
        if start > total {
            return Used::failed(format!("error: {shown} has only {total} lines."));
        }
        let mut body = String::new();
        let mut end = start - 1;
        for line in &lines[start - 1..] {
            if !body.is_empty() && body.len() + line.len() + 1 > self.result_chars {
                break;
            }
            body.push_str(line);
            body.push('\n');
            end += 1;
        }
        let mut out = format!("{} (lines {start}-{end} of {total})\n{body}", file.path);
        if end < total {
            out.push_str(&format!("[the file continues: read it again with start_line {} for the rest]\n", end + 1));
        }
        Used::ok(out)
    }

    async fn search(&self, args: &Value) -> Used {
        let Some(query) = arg(args, &["query", "pattern", "text", "q"]).map(str::to_string) else {
            return Used::failed("error: give the text to search for, for example {\"query\": \"def add\"}");
        };
        let root = self.root.clone();
        let path = arg(args, &["path", "folder", "dir"]).unwrap_or("").to_string();
        let shown = query.clone();
        let found = tokio::task::spawn_blocking(move || workspace::search(&root, &path, &query, 30)).await;
        match found {
            Ok(Ok(hits)) if hits.hits.is_empty() => Used::ok(format!("No lines contain \"{shown}\".")),
            Ok(Ok(hits)) => {
                let mut out: String = hits.hits.iter().map(|h| format!("{}:{}: {}\n", h.path, h.line, h.text)).collect();
                if hits.truncated {
                    out.push_str("[more matches exist: search a subfolder or a longer phrase]\n");
                }
                Used::ok(out)
            }
            Ok(Err(e)) => Used::error(e),
            Err(e) => Used::error(Error::other(e)),
        }
    }

    /// Change or create a file: work out the new text, show the user the difference (unless
    /// edits are pre-approved here), then write it.
    async fn change_file(&mut self, rel: &str, make: impl FnOnce(Option<&str>) -> Result<String>) -> Used {
        let current = |root: PathBuf, rel: String| async move {
            tokio::task::spawn_blocking(move || -> Result<Option<String>> {
                let path = workspace::resolve(&root, &rel)?;
                if path.is_dir() {
                    return Err(Error::Invalid(format!("{rel} is a folder.")));
                }
                if !path.exists() {
                    return Ok(None);
                }
                let file = workspace::read_text(&root, &rel, workspace::MAX_FILE_BYTES)?;
                if file.truncated {
                    return Err(Error::Invalid(format!("{rel} is too large to edit here.")));
                }
                Ok(Some(file.text))
            })
            .await
            .map_err(Error::other)?
        };
        let old = match current(self.root.clone(), rel.to_string()).await {
            Ok(o) => o,
            Err(e) => return Used::error(e),
        };
        let new = match make(old.as_deref()) {
            Ok(n) => n,
            Err(e) => return Used::error(e),
        };
        if old.as_deref() == Some(new.as_str()) {
            return Used::ok("No change was needed: the file already reads that way.");
        }
        let shown = match workspace::resolve(&self.root, rel) {
            Ok(p) => workspace::relative(&self.root, &p),
            Err(e) => return Used::error(e),
        };
        if let Err(e) = workspace::check_writable(&self.root, rel, new.len()) {
            return Used::error(e);
        }
        let (added, removed) = workspace::diff_stats(old.as_deref().unwrap_or(""), &new);
        let wipes = old.as_deref().is_some_and(|o| !o.trim().is_empty()) && new.trim().is_empty();
        let guts = removed > 20 && added * 4 < removed;
        let destructive = wipes || guts;
        let summary = match &old {
            Some(_) => format!("Change {shown} (+{added} −{removed} lines)"),
            None => format!("Create {shown} ({added} lines)"),
        };
        let ws = match self.workspace() {
            Ok(w) => w,
            Err(e) => return Used { stop: true, ..Used::error(e) },
        };
        let approval = if ws.auto_edit && !destructive {
            let _ = self.app.store.log_audit("edit", &format!("{summary} in {}", ws.name), "auto: edits are pre-approved for this workspace");
            "auto"
        } else {
            let reason = if wipes {
                "This would empty the file.".to_string()
            } else if guts {
                format!("This removes {removed} lines and adds only {added}, so it is shown to you even though edits are pre-approved.")
            } else if old.is_some() {
                "The assistant wants to change this file.".to_string()
            } else {
                "The assistant wants to create this file.".to_string()
            };
            let request = Approval {
                id: new_id("apr"),
                conversation_id: self.conversation_id.to_string(),
                workspace_id: self.workspace_id.clone(),
                kind: ApprovalKind::Edit,
                title: if old.is_some() { format!("Edit {shown}") } else { format!("Create {shown}") },
                path: Some(shown.clone()),
                diff: Some(workspace::unified_diff(&shown, old.as_deref(), &new)),
                command: None,
                destructive,
                reason,
            };
            match self.approve(request, &format!("{summary} in {}", ws.name)).await {
                Ok(word) => word,
                Err(used) => return used,
            }
        };
        // The user may have taken a while: make sure the file is still what the diff showed.
        match current(self.root.clone(), rel.to_string()).await {
            Ok(now) if now == old => {}
            Ok(_) => return Used { approval: Some(approval), ..Used::failed("error: the file changed on disk in the meantime. Read it again before changing it.") },
            Err(e) => return Used { approval: Some(approval), ..Used::error(e) },
        }
        let (root, target, text) = (self.root.clone(), rel.to_string(), new);
        let written = tokio::task::spawn_blocking(move || workspace::write_text(&root, &target, &text)).await;
        match written {
            Ok(Ok(w)) => {
                self.edits += 1;
                if !self.trace.changed_files.contains(&w.path) {
                    self.trace.changed_files.push(w.path.clone());
                }
                let text = if w.created { format!("Created {} ({added} lines).", w.path) } else { format!("Saved {} (+{added} −{removed} lines).", w.path) };
                Used { approval: Some(approval), ..Used::ok(text) }
            }
            Ok(Err(e)) => Used { approval: Some(approval), ..Used::error(e) },
            Err(e) => Used { approval: Some(approval), ..Used::error(Error::other(e)) },
        }
    }

    async fn edit_file(&mut self, args: &Value) -> Used {
        let (Some(path), Some(find), Some(replace)) = (arg(args, PATH_KEYS), arg(args, &["old_text", "old_str", "old_string", "old", "search"]), arg(args, &["new_text", "new_str", "new_string", "new", "replace"])) else {
            return Used::failed("error: edit_file needs path, old_text and new_text.");
        };
        let (path, find, replace) = (path.to_string(), find.to_string(), replace.to_string());
        let shown = path.clone();
        self.change_file(&path, move |old| match old {
            Some(text) => workspace::apply_edit(text, &find, &replace),
            None => Err(Error::NotFound(format!("There is no file named {shown} in the workspace. Use write_file to create it."))),
        })
        .await
    }

    async fn write_file(&mut self, args: &Value) -> Used {
        let (Some(path), Some(content)) = (arg(args, PATH_KEYS), arg(args, &["content", "contents", "text", "new_text"])) else {
            return Used::failed("error: write_file needs path and content.");
        };
        let (path, content) = (path.to_string(), content.to_string());
        self.change_file(&path, move |_| Ok(content)).await
    }

    async fn run(&mut self, args: &Value) -> Used {
        let Some(command) = arg(args, &["command", "cmd"]).map(|c| c.trim().to_string()).filter(|c| !c.is_empty()) else {
            return Used::failed("error: give the command to run, for example {\"command\": \"python -m pytest -q\"}");
        };
        let ws = match self.workspace() {
            Ok(w) => w,
            Err(e) => return Used { stop: true, ..Used::error(e) },
        };
        let risk = workspace::assess_command(&command);
        let isolation = self.app.sandbox().isolation();
        let confined = isolation.confines_files();
        let summary = format!("Run `{}` in {}", clip(&command, 200), ws.name);
        let approval = if confined && workspace::command_allowed(&command, &ws.allowed_commands) {
            let _ = self.app.store.log_audit("run", &summary, "auto: this command is pre-approved for this workspace");
            "auto"
        } else {
            let reason = match (&risk.reason, confined) {
                (Some(why), _) => format!("Asking because {why}."),
                (None, false) => "This device has no sandbox that confines commands, so it would run with your own permissions.".to_string(),
                (None, true) => "The assistant wants to run this in the sandbox: no network, and it can only write inside the workspace.".to_string(),
            };
            let request = Approval {
                id: new_id("apr"),
                conversation_id: self.conversation_id.to_string(),
                workspace_id: self.workspace_id.clone(),
                kind: ApprovalKind::Run,
                title: format!("Run {}", clip(&command, 80)),
                path: None,
                diff: None,
                command: Some(command.clone()),
                // Without a sandbox nothing limits the command, so it is never remembered.
                destructive: risk.destructive || !confined,
                reason,
            };
            match self.approve(request, &summary).await {
                Ok(word) => word,
                Err(used) => {
                    self.declined_run |= used.approval == Some("denied");
                    return used;
                }
            }
        };
        let run = workspace::run_command(self.app.sandbox(), &self.root, &command, self.command_timeout);
        let output = tokio::select! {
            out = run => out,
            _ = self.cancel.cancelled() => return Used { approval: Some(approval), ..Used::stopped() },
        };
        match output {
            Ok(out) => {
                if workspace::is_check_command(&command) {
                    self.last_check = Some((command.clone(), out.success(), out.code, self.edits));
                }
                let status = if out.timed_out {
                    format!("stopped after {} s (time limit)", self.command_timeout.as_secs())
                } else {
                    match out.code {
                        Some(code) => format!("exit code {code}"),
                        None => "ended by a signal".to_string(),
                    }
                };
                let body = out.combined(self.result_chars);
                let text = if body.trim().is_empty() { format!("{status}\n(no output)") } else { format!("{status}\n{body}") };
                Used { text, ok: out.success(), approval: Some(approval), stop: false }
            }
            Err(e) => Used { approval: Some(approval), ..Used::error(e) },
        }
    }

    fn unchecked_ask(&self) -> Option<(bool, String)> {
        unchecked_ask(self.edits, self.declined_run, self.last_check.as_ref(), &self.nudged)
    }

    async fn git_diff(&self) -> Used {
        match workspace::git_info(self.app.sandbox(), &self.root).await {
            Ok(info) if !info.is_repo => Used::ok("This workspace is not a git repository."),
            Ok(info) if info.files.is_empty() => Used::ok(format!("On branch {}. There are no uncommitted changes.", info.branch.as_deref().unwrap_or("(unknown)"))),
            Ok(info) => {
                let mut out = format!("On branch {}.\n", info.branch.as_deref().unwrap_or("(unknown)"));
                for f in &info.files {
                    out.push_str(&format!("{}: {}\n", f.state, f.path));
                }
                out.push('\n');
                out.push_str(&info.diff);
                let n = out.chars().count();
                if n > self.result_chars {
                    out = out.chars().take(self.result_chars).collect();
                    out.push_str("\n[the diff continues: read the changed files for the rest]\n");
                }
                Used::ok(out)
            }
            Err(e) => Used::error(e),
        }
    }

    /// Run one tool call and record it.
    async fn use_tool(&mut self, call: &ToolCall, said: Option<String>) -> Used {
        self.emit(TurnEvent::ToolCall { name: call.name.clone(), arguments: call.arguments.clone() });
        let parsed = serde_json::from_str::<Value>(&call.arguments).ok().filter(|v| v.is_object());
        let used = match (&parsed, call.name.as_str()) {
            (None, _) => Used::failed("error: the arguments were not a valid JSON object. Call the tool again with valid JSON."),
            (Some(args), "list_files") => self.list_files(args).await,
            (Some(args), "read_file") => self.read_file(args).await,
            (Some(args), "search") => self.search(args).await,
            (Some(args), "edit_file") => self.edit_file(args).await,
            (Some(args), "write_file") => self.write_file(args).await,
            (Some(args), "run") => self.run(args).await,
            (Some(_), "git_diff") => self.git_diff().await,
            (Some(_), other) => Used::failed(format!("error: there is no tool named {other}. The tools are list_files, read_file, search, edit_file, write_file, run and git_diff.")),
        };
        self.emit(TurnEvent::ToolResult { name: call.name.clone(), result: clip(&used.text, 2000) });
        self.trace.steps.push(AgentStep { tool: call.name.clone(), arguments: parsed.unwrap_or_else(|| Value::String(clip(&call.arguments, 400))), result: clip(&used.text, 1200), ok: used.ok, approval: used.approval.map(str::to_string), said });
        used
    }
}

/// The part of the system prompt that explains the workspace and how to work in it.
fn guidance(workspace: &Workspace, listing: &str, sandboxed: bool) -> String {
    let mut s = format!("You are working on the user's project in the folder \"{}\" on this device, and you can act on it with tools: list_files, read_file and search to look around, edit_file and write_file to change files, run to run a command, git_diff to see uncommitted changes.\n", workspace.name);
    s.push_str("How to work:\n");
    s.push_str("- Look before you change anything: read a file before editing it.\n");
    s.push_str("- Make the smallest change that does the job. When the project has tests or a build, run them after your change and fix what fails.\n");
    s.push_str("- Paths are relative to the workspace folder. You cannot reach anything outside it.");
    s.push_str(if sandboxed { " Commands run without network access.\n" } else { "\n" });
    s.push_str("- The user may decline a change or a command. If that happens, do not try the same thing again.\n");
    s.push_str("- When you are done, reply without calling a tool: say briefly what you changed and what you checked. Do not claim a result you did not see.\n");
    if !listing.is_empty() {
        s.push_str("The workspace contains:\n");
        s.push_str(listing);
    }
    s
}

impl App {
    /// Run an agent turn. The caller has stored the user's message and holds the
    /// conversation's lock; this returns the reply and its route card.
    pub(crate) async fn agent_turn(&self, input: AgentInput<'_>, events: &UnboundedSender<TurnEvent>, cancel: &CancellationToken) -> Result<AgentOutput> {
        let started = Instant::now();
        let emit = |e: TurnEvent| {
            let _ = events.send(e);
        };
        let root = PathBuf::from(&input.workspace.path);
        if !root.is_dir() {
            return Err(Error::NotFound(format!("The workspace folder {} no longer exists.", input.workspace.path)));
        }

        // An agent turn is coding work whatever the wording; keep the classifier's reading of
        // it when that is already code or debugging.
        let mut classification = route::classify(&ClassifyInput { text: input.text, has_documents: false, has_tools: false, has_schema: false, studio: "code", previous: input.previous_kind, earlier: "" });
        if !matches!(classification.kind, TaskKind::Code | TaskKind::Debug) {
            classification.kind = TaskKind::Code;
        }
        if classification.difficulty == Difficulty::Low {
            classification.difficulty = Difficulty::Medium;
        }
        classification.signals.push("a task for the coding assistant in a workspace".into());

        let history_tokens: usize = input.history.iter().map(|m| estimate_tokens(&m.content) + 6).sum();
        let Planned { plan, candidates } = self.plan_for(&classification, input.mode, input.pinned, 1500 + estimate_tokens(input.text), history_tokens).await?;
        // One model does the whole task: the most capable one in the plan that can call tools.
        let can_use_tools = |id: &str| candidates.iter().any(|c| c.model_id == id && c.tools);
        let chosen: Rung = match plan.rungs.iter().rev().find(|r| can_use_tools(&r.model_id)) {
            Some(r) => r.clone(),
            None => {
                let best = candidates.iter().filter(|c| c.fits && c.tools).max_by(|a, b| a.rank.total_cmp(&b.rank));
                let Some(c) = best else {
                    return Err(Error::Invalid("None of the installed models can use tools, which the coding assistant needs. Install one of the catalog models.".into()));
                };
                Rung { model_id: c.model_id.clone(), name: c.name.clone(), strategy: Strategy::Agent, think_budget: 0, repairs: 0, max_tokens: 1536, p: 0.0, evidence: 0, seconds: 0.0, samples: 1 }
            }
        };

        let mut card = RouteCard::new(&classification, &plan);
        card.planned = vec![Rung { strategy: Strategy::Agent, think_budget: 0, repairs: 0, ..chosen.clone() }];
        card.notes.push(format!("The coding assistant uses one model from start to finish: {}, the most capable one in this plan that can use tools.", chosen.name));
        card.agent = Some(AgentTrace::default());
        emit(TurnEvent::Plan { card: Box::new(card.clone()) });

        let was_loaded = self.pool.is_loaded(&chosen.model_id).await;
        if !was_loaded {
            emit(TurnEvent::Loading { model_id: chosen.model_id.clone(), name: chosen.name.clone() });
        }
        let load_started = Instant::now();
        let engine = self.hub.acquire(&chosen.model_id).await?;
        let load_ms = if was_loaded { 0 } else { load_started.elapsed().as_millis() as u64 };
        let identity = self.hub.identity(&chosen.model_id);
        emit(TurnEvent::Stage { index: 0, model_id: chosen.model_id.clone(), name: chosen.name.clone(), strategy: Strategy::Agent.as_str().into(), attempt: 0 });

        // Budget: the window, less the tool definitions and the room one reply needs.
        let tools = agent_tools();
        let ctx = engine.context_tokens() as usize;
        let tool_tokens: usize = tools.iter().map(|t| estimate_tokens(&t.description) + estimate_tokens(&t.parameters.to_string()) + 16).sum();
        let max_tokens: u32 = if ctx >= 8192 { 1536 } else { 1024 };
        let budget = ctx.saturating_sub(tool_tokens + max_tokens as usize + 96).max(1024);
        let (max_rounds, command_timeout) = match input.mode {
            Mode::Speed => (8u32, Duration::from_secs(60)),
            Mode::Balanced => (16, Duration::from_secs(120)),
            Mode::Max => (28, Duration::from_secs(300)),
        };

        let listing = {
            let r = root.clone();
            let tree = tokio::task::spawn_blocking(move || workspace::tree(&r, "", 2, 40)).await.map_err(Error::other)??;
            let mut s: String = tree.entries.iter().map(|e| if e.dir { format!("{}/\n", e.path) } else { format!("{}\n", e.path) }).collect();
            if tree.truncated {
                s.push_str("(and more: use list_files)\n");
            }
            s
        };
        let sandboxed = self.sandbox().isolation().confines_files();
        let guide = guidance(&input.workspace, &listing, sandboxed);
        let parts = Parts { studio: "code", kind: classification.kind, instructions: input.instructions, memory: input.memory, summary: &input.conv.summary, history: input.history, user: input.text, passages: &[], date: input.date, guidance: &guide };
        // Earlier turns may take at most half of the budget; the rest is working room.
        let rendered = context::render(&parts, &identity, ctx as u32, (ctx - budget + budget / 2) as u32);
        card.dropped_turns = rendered.dropped_turns;
        let mut messages = rendered.messages;
        let base_len = messages.len();

        let finish_check = finish_check_enabled();
        let mut agent = Agent {
            app: self,
            conversation_id: &input.conv.id,
            workspace_id: input.workspace.id.clone(),
            root,
            events,
            cancel,
            trace: AgentTrace::default(),
            edits: 0,
            last_check: None,
            result_chars: (budget * 3 / 4).clamp(1200, 8000),
            command_timeout,
            declined_run: false,
            nudged: Vec::new(),
        };

        let mut stage = Stage {
            model_id: chosen.model_id.clone(),
            name: chosen.name.clone(),
            strategy: Strategy::Agent.as_str().into(),
            attempt: 0,
            think_budget: 0,
            load_ms,
            ms: 0,
            prompt_tokens: 0,
            cached_tokens: 0,
            completion_tokens: 0,
            gen_tps: 0.0,
            prompt_tps: 0.0,
            confidence: None,
            checks: Vec::new(),
            outcome: StageOutcome::Accepted,
            note: None,
        };
        let (mut gen_ms, mut prompt_ms) = (0.0f64, 0.0f64);
        let mut content = String::new();
        let mut reasoning = String::new();
        let mut finished = false;
        let mut cut_off = false;
        let mut stopped = false;
        let mut repeats: (String, u32) = (String::new(), 0);
        let mut stuck = false;

        let mut absorb = |stage: &mut Stage, outcome: &crate::engine::ChatOutcome, reasoning: &mut String| {
            stage.prompt_tokens += outcome.usage.prompt_tokens;
            stage.cached_tokens += outcome.usage.cached_tokens;
            stage.completion_tokens += outcome.usage.completion_tokens;
            stage.ms += outcome.wall_ms;
            gen_ms += outcome.timings.gen_ms;
            prompt_ms += outcome.timings.prompt_ms;
            if !outcome.reasoning.is_empty() {
                if !reasoning.is_empty() {
                    reasoning.push('\n');
                }
                reasoning.push_str(&outcome.reasoning);
            }
        };

        'rounds: for round in 0..max_rounds {
            if cancel.is_cancelled() {
                stopped = true;
                break;
            }
            shrink(&mut messages, base_len, budget);
            let mut req = ChatRequest::new(messages.clone());
            req.tools = tools.clone();
            req.max_tokens = max_tokens;
            req.sampling = Sampling::PRECISE;
            req.thinking = Thinking::Off;
            let outcome = self.runner.chat(engine.as_ref(), req, &Some(events.clone()), cancel).await?;
            agent.trace.rounds += 1;
            absorb(&mut stage, &outcome, &mut reasoning);
            if outcome.finish == Finish::Cancelled {
                content = outcome.content;
                stopped = true;
                break;
            }
            if outcome.tool_calls.is_empty() {
                // Wanting to finish with an unconfirmed change: send it back once to check,
                // while there are rounds enough to run something, fix it and report.
                let complete = !outcome.content.trim().is_empty() && outcome.finish != Finish::Length;
                if complete && finish_check && agent.trace.nudges < MAX_NUDGES && max_rounds - round > 3 {
                    if let Some((failed, ask)) = agent.unchecked_ask() {
                        agent.trace.nudges += 1;
                        agent.nudged.push((failed, agent.edits));
                        emit(TurnEvent::Reset { reason: if failed { "The last check failed; asking the assistant to fix it before finishing.".into() } else { "Asking the assistant to check its change before finishing.".into() } });
                        messages.push(ChatMessage::assistant(outcome.content.clone()));
                        messages.push(ChatMessage::user(ask));
                        continue;
                    }
                }
                content = outcome.content;
                cut_off = outcome.finish == Finish::Length;
                finished = !content.trim().is_empty();
                break;
            }
            // The model is acting: what it said so far was a remark on the way, not the reply.
            let said = Some(outcome.content.trim().to_string()).filter(|s| !s.is_empty());
            let first_args = serde_json::from_str::<Value>(&outcome.tool_calls[0].arguments).unwrap_or(Value::Null);
            emit(TurnEvent::Reset { reason: describe_call(&outcome.tool_calls[0].name, &first_args) });
            messages.push(ChatMessage::assistant_calls(outcome.content.clone(), outcome.tool_calls.clone()));
            for (i, call) in outcome.tool_calls.iter().enumerate() {
                let signature = format!("{}|{}", call.name, call.arguments);
                if repeats.0 == signature {
                    repeats.1 += 1;
                } else {
                    repeats = (signature, 1);
                }
                let used = if repeats.1 >= 3 {
                    stuck = true;
                    Used::failed("error: you have made exactly this call three times in a row. Stop repeating it.")
                } else {
                    agent.use_tool(call, if i == 0 { said.clone() } else { None }).await
                };
                messages.push(ChatMessage::tool(call.id.clone(), used.text.clone()));
                if used.stop {
                    // Tool calls after this one were not run; tell the transcript so.
                    for later in &outcome.tool_calls[i + 1..] {
                        messages.push(ChatMessage::tool(later.id.clone(), "not run: the task was stopped"));
                    }
                    stopped = true;
                    break 'rounds;
                }
            }
            if stuck {
                break;
            }
        }

        // Out of steps, stuck, or silent: ask once for a closing report, with no tools on offer.
        let hit_limit = !finished && !stopped && !cut_off;
        if hit_limit && !cancel.is_cancelled() {
            agent.trace.hit_limit = true;
            let why = if stuck { "You kept repeating the same step." } else { "You have used all the steps available for this task." };
            messages.push(ChatMessage::user(format!("{why} Do not call any tool. Say briefly what you did, what you found, and what is still left to do.")));
            shrink(&mut messages, base_len, budget);
            let mut req = ChatRequest::new(messages.clone());
            req.max_tokens = max_tokens.min(768);
            req.sampling = Sampling::PRECISE;
            let outcome = self.runner.chat(engine.as_ref(), req, &Some(events.clone()), cancel).await?;
            agent.trace.rounds += 1;
            absorb(&mut stage, &outcome, &mut reasoning);
            stopped = outcome.finish == Finish::Cancelled;
            content = outcome.content;
        }
        drop(absorb);

        // Checks: did it report back, and does anything it ran confirm its changes?
        let mut checks: Vec<Check> = Vec::new();
        if !stopped {
            if agent.trace.hit_limit {
                checks.push(Check::new("complete", false, if stuck { "the assistant got stuck repeating a step and was stopped" } else { "the assistant ran out of steps before finishing" }));
            } else if cut_off {
                checks.push(Check::new("complete", false, "the closing report was cut off at the length limit"));
            } else {
                checks.push(Check::new("complete", true, "the assistant finished and reported back"));
            }
            if agent.edits > 0 {
                match &agent.last_check {
                    Some((command, ok, code, edits_before)) if *edits_before == agent.edits => {
                        let shown = clip(command, 80);
                        let detail = if *ok { format!("`{shown}` succeeded after the last change") } else { format!("`{shown}` failed after the last change ({})", code.map(|c| format!("exit code {c}")).unwrap_or_else(|| "no exit code".into())) };
                        checks.push(Check::new("tests", *ok, detail));
                    }
                    Some(_) => card.notes.push("Files were changed after the last build or test run, so nothing confirms the final state.".into()),
                    None => card.notes.push("No build or test command was run after the changes, so nothing confirms that they work.".into()),
                }
            }
        }
        for check in &checks {
            emit(TurnEvent::Check { check: check.clone() });
        }
        let failed = checks.iter().any(|c| !c.passed);
        stage.outcome = if stopped {
            StageOutcome::Stopped
        } else if failed {
            StageOutcome::BestAvailable
        } else {
            StageOutcome::Accepted
        };
        stage.gen_tps = if gen_ms > 0.0 { stage.completion_tokens as f64 / (gen_ms / 1000.0) } else { 0.0 };
        let fresh = stage.prompt_tokens.saturating_sub(stage.cached_tokens);
        stage.prompt_tps = if prompt_ms > 0.0 && fresh > 0 { fresh as f64 / (prompt_ms / 1000.0) } else { 0.0 };
        stage.checks = checks.clone();

        card.verified = if failed {
            Some(false)
        } else if checks.iter().any(|c| c.name != "complete") {
            Some(true)
        } else {
            None
        };
        card.prompt_tokens = fresh;
        card.completion_tokens = stage.completion_tokens;
        card.stages.push(stage);
        card.stopped = stopped;
        card.answered_by = Some(Answered { model_id: chosen.model_id.clone(), name: identity.name.clone(), base_model: identity.base_model.clone(), publisher: identity.publisher.clone() });
        card.agent = Some(agent.trace);
        card.total_ms = started.elapsed().as_millis() as u64;
        Ok(AgentOutput { content, reasoning, card })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_tool_output_is_dropped_before_the_window_overflows() {
        let long = "x".repeat(3000);
        let mut messages = vec![ChatMessage::system("rules"), ChatMessage::user("fix the bug")];
        for i in 0..5 {
            let call = ToolCall { id: format!("c{i}"), name: "write_file".into(), arguments: json!({"path": format!("f{i}.txt"), "content": long}).to_string() };
            messages.push(ChatMessage::assistant_calls("", vec![call]));
            messages.push(ChatMessage::tool(format!("c{i}"), format!("file f{i}.txt (lines 1-80 of 80)\n{long}")));
        }
        let before = tokens_of(&messages);
        assert!(!shrink(&mut messages.clone(), 2, before + 10), "nothing is touched while it fits");
        assert!(shrink(&mut messages, 2, before / 2));
        assert!(tokens_of(&messages) <= before / 2, "{} tokens after shrinking from {before}", tokens_of(&messages));
        // The task and the two latest results are intact; old results keep their first line.
        assert_eq!(messages[1].content, "fix the bug");
        let results: Vec<&ChatMessage> = messages.iter().filter(|m| m.role == "tool").collect();
        assert!(results[4].content.len() > 3000 && results[3].content.len() > 3000);
        assert!(results[0].content.starts_with("file f0.txt (lines 1-80 of 80)\n[the rest of this output was dropped"));
        // Arguments that were shortened are still valid JSON with the path kept.
        let first_call = &messages[2].tool_calls[0];
        let args: Value = serde_json::from_str(&first_call.arguments).unwrap();
        assert_eq!(args["path"], "f0.txt");
        assert_eq!(args["content"], "[dropped to save space]");
        // Every call still has its result, in order.
        let ids: Vec<String> = messages.iter().filter(|m| m.role == "tool").filter_map(|m| m.tool_call_id.clone()).collect();
        assert_eq!(ids, vec!["c0", "c1", "c2", "c3", "c4"]);
    }

    #[test]
    fn an_unconfirmed_change_is_sent_back_once_for_each_reason() {
        let check = |ok: bool, edits_before: usize| ("python -m pytest -q".to_string(), ok, Some(i32::from(!ok)), edits_before);
        // Nothing changed, or the user declined running commands: finish as asked.
        assert_eq!(unchecked_ask(0, false, None, &[]), None);
        assert_eq!(unchecked_ask(2, true, None, &[]), None);
        // Changed, and nothing run since: ask for a check.
        let (failed, ask) = unchecked_ask(2, false, None, &[]).unwrap();
        assert!(!failed && ask.contains("run them now"), "{ask}");
        let older = check(true, 1);
        assert_eq!(unchecked_ask(2, false, Some(&older), &[]).map(|(f, _)| f), Some(false));
        // Confirmed after the last change: nothing to ask.
        let passed = check(true, 2);
        assert_eq!(unchecked_ask(2, false, Some(&passed), &[]), None);
        // Failed after the last change: ask for a fix, naming the command.
        let failing = check(false, 2);
        let (failed, ask) = unchecked_ask(2, false, Some(&failing), &[]).unwrap();
        assert!(failed && ask.contains("`python -m pytest -q`"), "{ask}");
        // The same reason is not given twice for the same state, but new edits reopen it.
        assert_eq!(unchecked_ask(2, false, Some(&failing), &[(true, 2)]), None);
        assert_eq!(unchecked_ask(2, false, None, &[(false, 2)]), None);
        assert!(unchecked_ask(3, false, None, &[(false, 2)]).is_some());
    }

    #[test]
    fn tool_arguments_accept_common_spellings() {
        let args = json!({"file_path": "a.py", "start": "12", "cmd": "ls"});
        assert_eq!(arg(&args, PATH_KEYS), Some("a.py"));
        assert_eq!(arg_number(&args, &["start_line", "start"]), Some(12));
        assert_eq!(arg(&args, &["command", "cmd"]), Some("ls"));
        assert_eq!(describe_call("read_file", &args), "Reading a.py");
        assert_eq!(describe_call("list_files", &json!({})), "Looking at the files in the workspace");
        assert_eq!(describe_call("run", &json!({"command": "pytest -q"})), "Running pytest -q");
        let names: Vec<String> = agent_tools().into_iter().map(|t| t.name).collect();
        assert_eq!(names, vec!["list_files", "read_file", "search", "edit_file", "write_file", "run", "git_diff"]);
    }
}
