//! The Code Studio's service: authorised folders, the user's own file and terminal actions,
//! and the approvals the coding assistant has to obtain.
//!
//! Three kinds of action exist here, and they are deliberately kept apart:
//!
//! * what the user does themselves (saving a file from the editor, typing a command into the
//!   terminal panel): done at once, inside the workspace, commands in the sandbox;
//! * what the assistant may do freely: read, list and search inside the workspace;
//! * what the assistant must ask for: changing a file or running a command. The user can
//!   pre-approve edits or particular commands per workspace, but anything that could destroy
//!   work asks every time, and on a device without a file-confining sandbox every command asks.
//!
//! Every decision is written to the audit ledger shown on the privacy page.

use super::{App, AppEvent};
use crate::error::{Error, Result};
use crate::sandbox::RunOutput;
use crate::store::Workspace;
use crate::workspace::{self, Approval, ApprovalKind, Decision, FileText, GitInfo, Tree, Written};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

/// Largest file sent to the editor.
const EDITOR_BYTES: usize = 512 << 10;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct WorkspacePatch {
    pub name: Option<String>,
    pub auto_edit: Option<bool>,
    pub allowed_commands: Option<Vec<String>>,
}

pub(crate) struct Pending {
    pub request: Approval,
    reply: oneshot::Sender<Decision>,
}

fn squeeze(command: &str) -> String {
    command.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Check command prefixes the user wants to pre-approve. Only single plain commands can be
/// remembered; anything that could destroy work is refused with the reason.
fn check_allowed_commands(list: &[String]) -> Result<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for entry in list {
        let entry = squeeze(entry);
        if entry.is_empty() || out.contains(&entry) {
            continue;
        }
        if entry.chars().count() > 200 {
            return Err(Error::Invalid("A pre-approved command can be at most 200 characters long.".into()));
        }
        let risk = workspace::assess_command(&entry);
        if let Some(reason) = risk.reason.filter(|_| risk.destructive) {
            return Err(Error::Invalid(format!("\"{entry}\" cannot be pre-approved because {reason}. Commands like that ask every time.")));
        }
        if !risk.simple {
            return Err(Error::Invalid(format!("\"{entry}\" cannot be pre-approved: only a single plain command can be, without pipes, chaining or redirection.")));
        }
        out.push(entry);
    }
    if out.len() > 50 {
        return Err(Error::Invalid("At most 50 commands can be pre-approved per workspace.".into()));
    }
    Ok(out)
}

/// What an ordinary (non-agent) Code Studio turn is told about the conversation's folder.
pub(crate) struct ProjectBrief {
    /// A short listing of the top of the workspace, one path per line.
    pub listing: String,
    /// Files the message names, with their text: (path, text).
    pub files: Vec<(String, String)>,
}

/// Look up the files a message names ("explain src/app.py", "why does parser.rs fail?") and
/// read them, so the model answers from the real file. Only names that resolve to exactly one
/// file inside the workspace count; nothing is guessed.
pub(crate) fn project_brief(root: &Path, message: &str, budget_chars: usize) -> ProjectBrief {
    let listing = match workspace::tree(root, "", 2, 40) {
        Ok(tree) => {
            let mut s: String = tree.entries.iter().map(|e| if e.dir { format!("{}/\n", e.path) } else { format!("{}\n", e.path) }).collect();
            if tree.truncated {
                s.push_str("(and more)\n");
            }
            s
        }
        Err(_) => String::new(),
    };
    let mut names: Vec<String> = Vec::new();
    for word in message.split_whitespace() {
        let word = word.trim_matches(|c: char| matches!(c, '"' | '\'' | '`' | '(' | ')' | '[' | ']' | '{' | '}' | '<' | '>' | ',' | ';' | ':' | '!' | '?' | '*')).trim_end_matches('.');
        let plausible = (3..=200).contains(&word.len()) && (word.contains('.') || word.contains('/')) && word.chars().any(|c| c.is_alphanumeric()) && !word.contains("://");
        if plausible && !names.iter().any(|n| n == word) {
            names.push(word.to_string());
        }
    }
    let mut paths: Vec<String> = Vec::new();
    let mut index: Option<Vec<workspace::Entry>> = None;
    for name in names.iter().take(40) {
        let direct = workspace::resolve(root, name).ok().filter(|p| p.is_file()).map(|p| workspace::relative(root, &p));
        let found = direct.or_else(|| {
            if name.contains('/') {
                return None;
            }
            // A bare file name: it counts when exactly one file in the workspace has it.
            let entries = index.get_or_insert_with(|| workspace::tree(root, "", 8, 4000).map(|t| t.entries).unwrap_or_default());
            let mut matches = entries.iter().filter(|e| !e.dir && e.name == *name);
            match (matches.next(), matches.next()) {
                (Some(only), None) => Some(only.path.clone()),
                _ => None,
            }
        });
        if let Some(path) = found {
            if !paths.contains(&path) {
                paths.push(path);
            }
        }
        if paths.len() >= 4 {
            break;
        }
    }
    let share = budget_chars / paths.len().max(1);
    let mut files = Vec::new();
    for path in paths {
        if let Ok(file) = workspace::read_text(root, &path, share.max(200)) {
            let mut text = file.text;
            if file.truncated {
                text.push_str("\n[the file continues; only its first part is shown]");
            }
            files.push((file.path, text));
        }
    }
    ProjectBrief { listing, files }
}

impl App {
    pub fn workspaces(&self) -> Result<Vec<Workspace>> {
        self.store.list_workspaces()
    }

    pub fn workspace(&self, id: &str) -> Result<Workspace> {
        self.store.get_workspace(id)
    }

    fn workspace_root(&self, id: &str) -> Result<(Workspace, PathBuf)> {
        let w = self.store.get_workspace(id)?;
        let root = PathBuf::from(&w.path);
        Ok((w, root))
    }

    /// Authorise a folder for the Code Studio.
    pub fn add_workspace(&self, path: &str, name: Option<&str>) -> Result<Workspace> {
        let canon = workspace::authorise(path)?;
        // Waystone's own data (conversations, memory, models) is never part of a workspace.
        let data = self.data_dir.canonicalize().unwrap_or_else(|_| self.data_dir.clone());
        if canon.starts_with(&data) || data.starts_with(&canon) {
            return Err(Error::Denied("that folder holds Waystone's own data. Choose a project folder.".into()));
        }
        let Some(text) = canon.to_str() else {
            return Err(Error::Invalid("That folder's name is not valid Unicode, which Waystone cannot store.".into()));
        };
        let known = self.store.list_workspaces()?.into_iter().any(|w| w.path == text);
        let fallback = canon.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Workspace".into());
        let name = name.map(str::trim).filter(|n| !n.is_empty()).map(|n| crate::util::clip(n, 80)).unwrap_or(fallback);
        let w = self.store.add_workspace(text, &name)?;
        if !known {
            self.store.log_audit("workspace", &format!("Authorised the folder {text} for the Code Studio."), "user")?;
        }
        Ok(w)
    }

    pub fn update_workspace(&self, id: &str, patch: WorkspacePatch) -> Result<Workspace> {
        let mut w = self.store.get_workspace(id)?;
        if let Some(name) = patch.name.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
            w.name = crate::util::clip(name, 80);
        }
        if let Some(auto) = patch.auto_edit {
            if auto != w.auto_edit {
                self.store.log_audit("workspace", &format!("File edits in {} {}.", w.name, if auto { "no longer ask first" } else { "ask first again" }), "user")?;
            }
            w.auto_edit = auto;
        }
        if let Some(list) = patch.allowed_commands {
            let list = check_allowed_commands(&list)?;
            if list != w.allowed_commands {
                let shown = if list.is_empty() { "none".to_string() } else { list.join(", ") };
                self.store.log_audit("workspace", &format!("Commands that run without asking in {}: {shown}.", w.name), "user")?;
            }
            w.allowed_commands = list;
        }
        self.store.save_workspace(&w)?;
        Ok(w)
    }

    /// Withdraw a folder's authorisation. Nothing on disk is touched.
    pub fn remove_workspace(&self, id: &str) -> Result<()> {
        let w = self.store.get_workspace(id)?;
        self.store.remove_workspace(id)?;
        self.store.log_audit("workspace", &format!("Withdrew the Code Studio's access to {}.", w.path), "user")?;
        Ok(())
    }

    pub async fn workspace_tree(&self, id: &str, path: &str, depth: usize) -> Result<Tree> {
        let (_, root) = self.workspace_root(id)?;
        let path = path.to_string();
        tokio::task::spawn_blocking(move || workspace::tree(&root, &path, depth, 2000)).await.map_err(Error::other)?
    }

    pub async fn workspace_file(&self, id: &str, path: &str) -> Result<FileText> {
        let (_, root) = self.workspace_root(id)?;
        let path = path.to_string();
        tokio::task::spawn_blocking(move || workspace::read_text(&root, &path, EDITOR_BYTES)).await.map_err(Error::other)?
    }

    /// Save a file from the editor: the user's own action, so there is nothing to approve.
    pub async fn workspace_save(&self, id: &str, path: &str, text: String) -> Result<Written> {
        let (_, root) = self.workspace_root(id)?;
        let path = path.to_string();
        tokio::task::spawn_blocking(move || workspace::write_text(&root, &path, &text)).await.map_err(Error::other)?
    }

    /// Run a command the user typed into the terminal panel. It goes through the same sandbox
    /// as the assistant's commands; the result says which isolation applied.
    pub async fn workspace_run(&self, id: &str, command: &str, timeout_secs: Option<u64>) -> Result<RunOutput> {
        let (_, root) = self.workspace_root(id)?;
        workspace::run_command(self.sandbox(), &root, command, Duration::from_secs(timeout_secs.unwrap_or(120))).await
    }

    pub async fn workspace_git(&self, id: &str) -> Result<GitInfo> {
        let (_, root) = self.workspace_root(id)?;
        workspace::git_info(self.sandbox(), &root).await
    }

    // ---- approvals ----

    /// Requests waiting for the user's decision.
    pub fn pending_approvals(&self) -> Vec<Approval> {
        let mut list: Vec<Approval> = self.approvals.lock().unwrap_or_else(|e| e.into_inner()).values().map(|p| p.request.clone()).collect();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        list
    }

    /// Record the user's decision on a pending request and let the waiting turn continue.
    ///
    /// "Allow always" is stored here, on the workspace, so that it holds from the very next
    /// action. A request flagged as destructive cannot be remembered: it is allowed once.
    pub fn decide(&self, approval_id: &str, decision: Decision) -> Result<Decision> {
        let Some(pending) = self.approvals.lock().unwrap_or_else(|e| e.into_inner()).remove(approval_id) else {
            return Err(Error::NotFound("That request is no longer waiting for an answer.".into()));
        };
        let request = &pending.request;
        let mut decision = decision;
        if decision == Decision::AllowAlways {
            let remembered = self.remember(request).unwrap_or(false);
            if !remembered {
                decision = Decision::Allow;
            }
        }
        let word = match decision {
            Decision::Allow => "allow",
            Decision::Deny => "deny",
            Decision::AllowAlways => "allow_always",
        };
        self.emit(AppEvent::ApprovalResolved { id: request.id.clone(), decision: word.to_string() });
        // The turn may have been stopped in the meantime; then nobody is listening.
        let _ = pending.reply.send(decision);
        Ok(decision)
    }

    /// Turn "allow always" into a workspace setting. Returns false when it cannot be.
    fn remember(&self, request: &Approval) -> Result<bool> {
        if request.destructive {
            return Ok(false);
        }
        let mut w = self.store.get_workspace(&request.workspace_id)?;
        match request.kind {
            ApprovalKind::Edit => {
                if !w.auto_edit {
                    w.auto_edit = true;
                    self.store.save_workspace(&w)?;
                    self.store.log_audit("workspace", &format!("File edits in {} no longer ask first.", w.name), "user")?;
                }
                Ok(true)
            }
            ApprovalKind::Run => {
                let Some(command) = request.command.as_deref().map(squeeze) else { return Ok(false) };
                let risk = workspace::assess_command(&command);
                if !risk.simple || risk.destructive || !self.sandbox().isolation().confines_files() {
                    return Ok(false);
                }
                if !w.allowed_commands.contains(&command) && w.allowed_commands.len() < 50 {
                    w.allowed_commands.push(command.clone());
                    self.store.save_workspace(&w)?;
                    self.store.log_audit("workspace", &format!("\"{command}\" now runs without asking in {}.", w.name), "user")?;
                }
                Ok(true)
            }
        }
    }

    /// Ask the user and wait for the answer. `None` when the turn was stopped while waiting.
    pub(crate) async fn ask(&self, request: Approval, cancel: &CancellationToken) -> Option<Decision> {
        let (tx, rx) = oneshot::channel();
        let id = request.id.clone();
        self.approvals.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), Pending { request: request.clone(), reply: tx });
        self.emit(AppEvent::Approval { request });
        tokio::select! {
            decision = rx => decision.ok(),
            _ = cancel.cancelled() => {
                if self.approvals.lock().unwrap_or_else(|e| e.into_inner()).remove(&id).is_some() {
                    self.emit(AppEvent::ApprovalResolved { id, decision: "withdrawn".into() });
                }
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_named_in_a_message_are_found() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("src/util")).unwrap();
        std::fs::create_dir_all(root.join("tests")).unwrap();
        std::fs::write(root.join("src/app.py"), "def add(a, b):\n    return a - b\n").unwrap();
        std::fs::write(root.join("src/util/text.py"), "def shout(s):\n    return s.upper()\n").unwrap();
        std::fs::write(root.join("tests/text.py"), "# same name, other folder\n").unwrap();
        std::fs::write(root.join("README.md"), "# Demo\n").unwrap();
        let brief = project_brief(root, "Why does `src/app.py` return the wrong sum? See also README.md, e.g. version 3.5 at https://example.com/a.py.", 4000);
        let names: Vec<&str> = brief.files.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(names, vec!["src/app.py", "README.md"]);
        assert!(brief.files[0].1.contains("return a - b"));
        assert!(brief.listing.contains("src/\n") && brief.listing.contains("README.md\n"));
        // A bare name that two files share is not guessed at; a unique one is found.
        assert!(project_brief(root, "what does text.py do", 4000).files.is_empty());
        assert_eq!(project_brief(root, "what does app.py do?", 4000).files[0].0, "src/app.py");
        // Nothing outside the workspace is ever read.
        assert!(project_brief(root, "show me ../../etc/passwd and /etc/hostname", 4000).files.is_empty());
        // Long files are cut to the budget and say so.
        std::fs::write(root.join("big.txt"), "line\n".repeat(2000)).unwrap();
        let cut = project_brief(root, "summarise big.txt", 600);
        assert!(cut.files[0].1.len() < 700 && cut.files[0].1.ends_with("only its first part is shown]"));
    }

    #[test]
    fn pre_approved_commands_are_checked() {
        let ok = check_allowed_commands(&["  pytest   -q ".into(), "cargo test".into(), "pytest -q".into(), "".into()]).unwrap();
        assert_eq!(ok, vec!["pytest -q".to_string(), "cargo test".to_string()]);
        for bad in ["rm -rf build", "git push", "pytest && echo done", "make > log.txt", "sudo make install"] {
            let err = check_allowed_commands(&[bad.to_string()]).unwrap_err().to_string();
            assert!(err.contains("cannot be pre-approved"), "{bad}: {err}");
        }
        assert!(check_allowed_commands(&["x".repeat(201)]).is_err());
        assert!(check_allowed_commands(&(0..51).map(|i| format!("cmd{i}")).collect::<Vec<_>>()).is_err());
    }
}
