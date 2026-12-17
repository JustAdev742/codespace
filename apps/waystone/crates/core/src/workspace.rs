//! Workspaces: folders the user has authorised for the Code Studio.
//!
//! Everything the editor and the coding assistant do to files goes through this module. It
//! enforces one rule: a path is only ever resolved inside the workspace root. Paths are
//! normalised without touching the disk, then walked component by component so that a symbolic
//! link pointing outside the workspace is refused wherever it sits in the path.
//!
//! Commands run through [`crate::sandbox`]. This module also judges a command line before it
//! runs ([`assess_command`]): whether it is a single plain command (the only kind that can be
//! pre-approved) and whether it could destroy work (which always needs the user's decision).
//! The sandbox limits what a command can do; the assessment decides when a person is asked.
//! Neither replaces the other.

use crate::error::{Error, Result};
use crate::sandbox::{RunOutput, RunSpec, Sandbox};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

/// Largest file read or written as text.
pub const MAX_FILE_BYTES: usize = 2 << 20;
/// Largest file searched.
const MAX_SEARCH_BYTES: u64 = 1 << 20;
/// Lines of a diff shown before it is cut.
const MAX_DIFF_LINES: usize = 600;

/// Folders that are never listed or searched: version-control data and generated trees that
/// would bury a project's own files. `.gitignore` rules apply on top of this.
const SKIP_DIRS: &[&str] = &[".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".tox", ".gradle", ".idea", ".dart_tool", ".next", ".turbo", "DerivedData", "Pods"];

fn outside(rel: &str) -> Error {
    Error::Denied(format!("{} is outside the workspace", if rel.is_empty() { "that path" } else { rel }))
}

fn canonical_root(root: &Path) -> Result<PathBuf> {
    let canon = root.canonicalize().map_err(|_| Error::NotFound("The workspace folder no longer exists.".into()))?;
    if !canon.is_dir() {
        return Err(Error::NotFound("The workspace folder no longer exists.".into()));
    }
    Ok(canon)
}

/// Check a folder the user wants to authorise and return its canonical path.
///
/// The file-system root and the home folder itself are refused: authorising them would hand
/// the assistant every project and every credential file at once.
pub fn authorise(path: &str) -> Result<PathBuf> {
    let given = Path::new(path.trim());
    if !given.is_absolute() {
        return Err(Error::Invalid("Give the folder's full path, for example /home/you/projects/app.".into()));
    }
    let canon = given.canonicalize().map_err(|_| Error::NotFound(format!("{} does not exist.", given.display())))?;
    if !canon.is_dir() {
        return Err(Error::Invalid(format!("{} is a file. Choose the folder that holds the project.", given.display())));
    }
    if canon.parent().is_none() {
        return Err(Error::Denied("the whole file system cannot be a workspace. Choose a project folder.".into()));
    }
    if let Some(home) = dirs::home_dir().and_then(|h| h.canonicalize().ok()) {
        if canon == home || home.starts_with(&canon) {
            return Err(Error::Denied("your home folder holds private files and credentials. Choose a project folder inside it.".into()));
        }
    }
    Ok(canon)
}

/// Resolve a path given by the interface or by a model to a real path inside the workspace.
///
/// Relative paths are taken from the workspace root. An absolute path is accepted only when
/// it already points inside the workspace (models tend to repeat paths they were shown).
/// `..` may not climb above the root, and no symbolic link on the way may lead outside it.
/// The result need not exist; whatever part of it exists has been checked.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf> {
    let root = canonical_root(root)?;
    let rel = rel.trim();
    if rel.contains('\0') {
        return Err(Error::Invalid("That is not a valid path.".into()));
    }
    let given = Path::new(rel);
    let relative: &Path = if given.is_absolute() { given.strip_prefix(&root).map_err(|_| outside(rel))? } else { given };
    let mut clean = PathBuf::new();
    for part in relative.components() {
        match part {
            Component::CurDir => {}
            Component::Normal(name) => clean.push(name),
            Component::ParentDir => {
                if !clean.pop() {
                    return Err(outside(rel));
                }
            }
            Component::RootDir | Component::Prefix(_) => return Err(outside(rel)),
        }
    }
    let mut current = root.clone();
    let mut parts = clean.components();
    while let Some(part) = parts.next() {
        let next = current.join(part);
        match std::fs::symlink_metadata(&next) {
            Ok(meta) if meta.file_type().is_symlink() => {
                let target = next.canonicalize().map_err(|_| Error::Denied(format!("{rel} goes through a broken link")))?;
                if !target.starts_with(&root) {
                    return Err(outside(rel));
                }
                current = target;
            }
            Ok(_) => current = next,
            Err(_) => {
                // Nothing exists from here on, so there is nothing left that could redirect.
                current = next;
                for rest in parts.by_ref() {
                    current.push(rest);
                }
                break;
            }
        }
    }
    Ok(current)
}

/// The path relative to the workspace root, with forward slashes.
pub fn relative(root: &Path, path: &Path) -> String {
    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let rel = path.strip_prefix(&root).unwrap_or(path);
    rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/")
}

/// Version-control internals are never written: a changed hook or config there would run
/// outside the sandbox the next time the user uses git.
fn inside_vcs(root: &Path, path: &Path) -> bool {
    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    path.strip_prefix(&root).unwrap_or(path).components().any(|c| {
        let name = c.as_os_str().to_string_lossy();
        name.eq_ignore_ascii_case(".git") || name.eq_ignore_ascii_case(".hg") || name.eq_ignore_ascii_case(".svn")
    })
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Entry {
    /// Path relative to the workspace root, with forward slashes.
    pub path: String,
    pub name: String,
    pub dir: bool,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Tree {
    pub entries: Vec<Entry>,
    /// More entries exist than were returned.
    pub truncated: bool,
}

fn walker(start: &Path, depth: Option<usize>) -> ignore::Walk {
    let mut b = ignore::WalkBuilder::new(start);
    b.max_depth(depth).hidden(false).follow_links(false).git_global(false).require_git(false).parents(true).sort_by_file_name(|a, b| a.cmp(b)).filter_entry(|e| {
        let name = e.file_name().to_string_lossy();
        if SKIP_DIRS.iter().any(|s| *s == name) {
            return false;
        }
        // A Rust build tree: `target` next to a Cargo.toml.
        !(name == "target" && e.path().parent().is_some_and(|p| p.join("Cargo.toml").is_file()))
    });
    b.build()
}

/// List files and folders below `rel`, depth-first in name order, leaving out what
/// `.gitignore` ignores.
pub fn tree(root: &Path, rel: &str, depth: usize, max_entries: usize) -> Result<Tree> {
    let start = resolve(root, rel)?;
    if !start.is_dir() {
        return Err(Error::Invalid(format!("{} is not a folder.", if rel.is_empty() { "That" } else { rel })));
    }
    let mut entries = Vec::new();
    let mut truncated = false;
    for entry in walker(&start, Some(depth.clamp(1, 12))).flatten() {
        if entry.depth() == 0 {
            continue;
        }
        if entries.len() >= max_entries {
            truncated = true;
            break;
        }
        let dir = entry.file_type().is_some_and(|t| t.is_dir());
        let bytes = if dir { 0 } else { entry.metadata().map(|m| m.len()).unwrap_or(0) };
        entries.push(Entry { path: relative(root, entry.path()), name: entry.file_name().to_string_lossy().into_owned(), dir, bytes });
    }
    Ok(Tree { entries, truncated })
}

/// A language id for syntax highlighting, from the file name.
pub fn language_of(path: &str) -> &'static str {
    let name = path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase();
    match name.as_str() {
        "dockerfile" => return "dockerfile",
        "makefile" | "gnumakefile" => return "makefile",
        "cmakelists.txt" => return "cmake",
        _ => {}
    }
    match name.rsplit('.').next().unwrap_or("") {
        "py" | "pyi" => "python",
        "js" | "mjs" | "cjs" => "javascript",
        "jsx" => "jsx",
        "ts" | "mts" | "cts" => "typescript",
        "tsx" => "tsx",
        "rs" => "rust",
        "c" | "h" => "c",
        "cc" | "cpp" | "cxx" | "hpp" | "hh" | "hxx" => "cpp",
        "cs" => "csharp",
        "java" => "java",
        "kt" | "kts" => "kotlin",
        "swift" => "swift",
        "go" => "go",
        "dart" => "dart",
        "rb" => "ruby",
        "php" => "php",
        "html" | "htm" => "html",
        "css" => "css",
        "scss" => "scss",
        "json" | "jsonc" => "json",
        "yaml" | "yml" => "yaml",
        "toml" => "toml",
        "xml" | "plist" | "csproj" | "uproject" => "xml",
        "md" | "markdown" => "markdown",
        "sh" | "bash" | "zsh" => "bash",
        "ps1" => "powershell",
        "sql" => "sql",
        "lua" => "lua",
        "gradle" => "groovy",
        "shader" | "hlsl" | "glsl" => "glsl",
        _ => "text",
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FileText {
    pub path: String,
    pub text: String,
    /// Size of the file on disk.
    pub bytes: u64,
    /// The file is larger than what was returned.
    pub truncated: bool,
    pub language: &'static str,
}

fn looks_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8000).any(|b| *b == 0)
}

/// Read a text file, returning at most `max_bytes` of it.
pub fn read_text(root: &Path, rel: &str, max_bytes: usize) -> Result<FileText> {
    use std::io::Read;
    let path = resolve(root, rel)?;
    let meta = std::fs::metadata(&path).map_err(|_| Error::NotFound(format!("There is no file named {rel} in the workspace.")))?;
    if meta.is_dir() {
        return Err(Error::Invalid(format!("{rel} is a folder, not a file.")));
    }
    let cap = max_bytes.min(MAX_FILE_BYTES);
    let mut buf = Vec::with_capacity(cap.min(meta.len() as usize) + 1);
    std::fs::File::open(&path)?.take(cap as u64 + 1).read_to_end(&mut buf)?;
    if looks_binary(&buf) {
        return Err(Error::Invalid(format!("{rel} is not a text file.")));
    }
    let truncated = buf.len() > cap;
    buf.truncate(cap);
    // Cutting at a byte limit can split a character; drop the broken tail.
    let text = match String::from_utf8(buf) {
        Ok(s) => s,
        Err(e) => {
            let valid = e.utf8_error().valid_up_to();
            let bytes = e.into_bytes();
            if truncated && bytes.len() - valid < 4 { String::from_utf8_lossy(&bytes[..valid]).into_owned() } else { String::from_utf8_lossy(&bytes).into_owned() }
        }
    };
    let shown = relative(root, &path);
    Ok(FileText { language: language_of(&shown), path: shown, text, bytes: meta.len(), truncated })
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Written {
    pub path: String,
    pub created: bool,
    pub bytes: u64,
}

/// Would [`write_text`] accept this path and size? Returns the resolved path. Used to refuse
/// a change before the user is asked to approve it.
pub fn check_writable(root: &Path, rel: &str, bytes: usize) -> Result<PathBuf> {
    let path = resolve(root, rel)?;
    if path == canonical_root(root)? {
        return Err(Error::Invalid("Give a file name inside the workspace.".into()));
    }
    if inside_vcs(root, &path) {
        return Err(Error::Denied("Waystone does not write inside version-control folders such as .git".into()));
    }
    if bytes > MAX_FILE_BYTES {
        return Err(Error::Invalid(format!("That file would be larger than {} MB, which is more than Waystone writes as text.", MAX_FILE_BYTES >> 20)));
    }
    if path.is_dir() {
        return Err(Error::Invalid(format!("{rel} is a folder.")));
    }
    Ok(path)
}

/// Write a text file inside the workspace, creating folders as needed. The file is replaced
/// in one step (written beside the target, then renamed), so a crash never leaves half a file.
pub fn write_text(root: &Path, rel: &str, text: &str) -> Result<Written> {
    use std::io::Write;
    let path = check_writable(root, rel, text.len())?;
    let parent = path.parent().ok_or_else(|| outside(rel))?;
    std::fs::create_dir_all(parent)?;
    let existing = std::fs::metadata(&path).ok();
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(text.as_bytes())?;
    tmp.flush()?;
    // Keep the mode of the file being replaced (an executable script stays executable); a new
    // file gets ordinary permissions rather than the temporary file's private ones.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = existing.as_ref().map(|m| m.permissions().mode() & 0o777).unwrap_or(0o644);
        let _ = std::fs::set_permissions(tmp.path(), std::fs::Permissions::from_mode(mode));
    }
    tmp.persist(&path).map_err(|e| Error::Io(e.error))?;
    Ok(Written { path: relative(root, &path), created: existing.is_none(), bytes: text.len() as u64 })
}

/// Replace one passage of a file's text. `find` must identify exactly one place.
///
/// Small models often reproduce a passage with slightly different trailing spaces or line
/// endings, so when there is no exact match the comparison is repeated line by line ignoring
/// trailing white space. Anything looser would risk editing the wrong place.
pub fn apply_edit(old: &str, find: &str, replace: &str) -> Result<String> {
    if find.is_empty() {
        return Err(Error::Invalid("old_text is empty. Give the exact lines to replace, or use write_file to create a file.".into()));
    }
    let exact = old.matches(find).count();
    if exact == 1 {
        return Ok(old.replacen(find, replace, 1));
    }
    if exact > 1 {
        return Err(Error::Invalid(format!("old_text appears {exact} times in the file. Include more of the surrounding lines so that it matches one place only.")));
    }
    let lines: Vec<&str> = old.split_inclusive('\n').collect();
    let wanted: Vec<&str> = find.lines().map(str::trim_end).collect();
    let wanted: &[&str] = {
        let start = wanted.iter().position(|l| !l.is_empty()).unwrap_or(0);
        let end = wanted.iter().rposition(|l| !l.is_empty()).map(|i| i + 1).unwrap_or(wanted.len());
        &wanted[start..end.max(start)]
    };
    if wanted.is_empty() {
        return Err(Error::Invalid("old_text contains only blank lines.".into()));
    }
    let mut found: Vec<usize> = Vec::new();
    if lines.len() >= wanted.len() {
        for i in 0..=lines.len() - wanted.len() {
            if wanted.iter().enumerate().all(|(k, w)| lines[i + k].trim_end() == *w) {
                found.push(i);
            }
        }
    }
    match found.as_slice() {
        [i] => {
            let mut out = String::with_capacity(old.len() + replace.len());
            out.extend(lines[..*i].iter().copied());
            out.push_str(replace);
            let last = lines[i + wanted.len() - 1];
            if last.ends_with('\n') && !replace.ends_with('\n') {
                out.push('\n');
            }
            out.extend(lines[i + wanted.len()..].iter().copied());
            Ok(out)
        }
        [] => Err(Error::Invalid("old_text was not found in the file. Read the file again and copy the lines exactly as they are.".into())),
        many => Err(Error::Invalid(format!("old_text matches {} places in the file. Include more of the surrounding lines so that it matches one place only.", many.len()))),
    }
}

/// A unified diff of a file's text before and after. `old` is `None` for a new file.
pub fn unified_diff(path: &str, old: Option<&str>, new: &str) -> String {
    let before = old.unwrap_or("");
    let diff = similar::TextDiff::from_lines(before, new);
    let a = if old.is_some() { format!("a/{path}") } else { "/dev/null".to_string() };
    let text = diff.unified_diff().context_radius(3).header(&a, &format!("b/{path}")).to_string();
    let total = text.lines().count();
    if total <= MAX_DIFF_LINES {
        return text;
    }
    let mut cut: String = text.lines().take(MAX_DIFF_LINES).collect::<Vec<_>>().join("\n");
    cut.push_str(&format!("\n… {} more lines of this diff are not shown\n", total - MAX_DIFF_LINES));
    cut
}

/// Lines added and removed between two versions of a text.
pub fn diff_stats(old: &str, new: &str) -> (usize, usize) {
    let diff = similar::TextDiff::from_lines(old, new);
    let (mut added, mut removed) = (0, 0);
    for change in diff.iter_all_changes() {
        match change.tag() {
            similar::ChangeTag::Insert => added += 1,
            similar::ChangeTag::Delete => removed += 1,
            similar::ChangeTag::Equal => {}
        }
    }
    (added, removed)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Hit {
    pub path: String,
    pub line: usize,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Hits {
    pub hits: Vec<Hit>,
    pub truncated: bool,
}

/// Find lines containing `query` (case-insensitive) in the workspace's text files.
pub fn search(root: &Path, rel: &str, query: &str, max_hits: usize) -> Result<Hits> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return Err(Error::Invalid("Give some text to search for.".into()));
    }
    let start = resolve(root, rel)?;
    let mut hits = Vec::new();
    let mut truncated = false;
    let mut visited = 0usize;
    'files: for entry in walker(&start, None).flatten() {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        visited += 1;
        if visited > 20_000 {
            truncated = true;
            break;
        }
        if entry.metadata().map(|m| m.len()).unwrap_or(u64::MAX) > MAX_SEARCH_BYTES {
            continue;
        }
        let Ok(bytes) = std::fs::read(entry.path()) else { continue };
        if looks_binary(&bytes) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        for (i, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(&needle) {
                if hits.len() >= max_hits {
                    truncated = true;
                    break 'files;
                }
                hits.push(Hit { path: relative(root, entry.path()), line: i + 1, text: crate::util::clip(line.trim(), 200) });
            }
        }
    }
    Ok(Hits { hits, truncated })
}

// ---- approvals ----

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalKind {
    Edit,
    Run,
}

/// A request for the user's decision before the assistant changes a file or runs a command.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Approval {
    pub id: String,
    pub conversation_id: String,
    pub workspace_id: String,
    pub kind: ApprovalKind,
    /// Short label, e.g. "Edit src/app.py" or "Run pytest -q".
    pub title: String,
    /// Edits: the file, relative to the workspace.
    pub path: Option<String>,
    /// Edits: what would change, as a unified diff.
    pub diff: Option<String>,
    /// Runs: the command line.
    pub command: Option<String>,
    /// It could delete or overwrite work, discard history, publish, or raise privileges.
    /// Such requests are never pre-approved and cannot be remembered.
    pub destructive: bool,
    /// Why the user is being asked, in plain words.
    pub reason: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    Allow,
    Deny,
    /// Allow, and stop asking for this kind of action in this workspace.
    AllowAlways,
}

// ---- commands ----

/// What a command line could do, judged before it runs.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Risk {
    /// It can delete or overwrite work, discard history, publish, or raise privileges.
    pub destructive: bool,
    /// One plain command: no pipes, chaining, redirection or substitution.
    pub simple: bool,
    /// Why it was flagged, in plain words.
    pub reason: Option<String>,
}

fn base_name(word: &str) -> &str {
    word.rsplit(['/', '\\']).next().unwrap_or(word)
}

/// Judge a command line. This is deliberately cautious: a false alarm costs one click, a miss
/// could cost someone's work.
pub fn assess_command(command: &str) -> Risk {
    let simple = !command.chars().any(|c| matches!(c, ';' | '&' | '|' | '<' | '>' | '`' | '\n' | '\r')) && !command.contains("$(") && !command.contains("${");
    let mut reason: Option<String> = None;
    let mut flag = |why: &str| {
        if reason.is_none() {
            reason = Some(why.to_string());
        }
    };
    // Split into words, treating shell operators as separators that start a new command.
    let spaced = command.replace("&&", " ; ").replace("||", " ; ").replace(['|', '(', ')', '\n', '\r', '`'], " ; ").replace(';', " ; ");
    let words: Vec<&str> = spaced.split_whitespace().collect();
    let mut at_start = true;
    let mut i = 0;
    while i < words.len() {
        let word = words[i].trim_matches(['"', '\'']);
        if word == ";" {
            at_start = true;
            i += 1;
            continue;
        }
        let rest = || words[i + 1..].iter().take_while(|w| **w != ";").map(|w| w.trim_matches(['"', '\''])).collect::<Vec<_>>();
        if at_start {
            // Wrappers that run another program: look at what they run.
            if matches!(base_name(word), "env" | "time" | "nice" | "nohup" | "exec" | "command" | "xargs" | "then" | "do" | "else") || (word.contains('=') && !word.starts_with('-')) {
                i += 1;
                continue;
            }
            at_start = false;
            let args = rest();
            let has = |flags: &[&str]| args.iter().any(|a| flags.contains(a));
            match base_name(word) {
                "rm" | "rmdir" | "unlink" | "shred" | "del" | "erase" | "rd" => flag("it deletes files"),
                "dd" | "truncate" | "mkfs" | "format" => flag("it overwrites data"),
                "mv" | "move" | "ren" => flag("it moves or renames files and can overwrite others"),
                "sudo" | "su" | "doas" | "runas" => flag("it asks for administrator rights"),
                "chmod" | "chown" | "chgrp" if args.iter().any(|a| a.starts_with('-') && a.contains('R')) => flag("it changes permissions for a whole tree"),
                "find" if has(&["-delete", "-exec", "-execdir", "-ok"]) => flag("it can delete or change the files it finds"),
                "sed" | "perl" | "ruby" if args.iter().any(|a| a.starts_with("-i") || (a.starts_with('-') && !a.starts_with("--") && a.contains('i') && base_name(word) != "ruby")) => flag("it edits files in place"),
                "git" => {
                    // The subcommand is the first word that is neither an option nor the
                    // value of an option such as `-C <path>`.
                    let mut sub = "";
                    let mut skip = false;
                    for a in &args {
                        if skip {
                            skip = false;
                        } else if matches!(*a, "-C" | "-c" | "--git-dir" | "--work-tree" | "--namespace" | "--exec-path") {
                            skip = true;
                        } else if !a.starts_with('-') {
                            sub = a;
                            break;
                        }
                    }
                    match sub {
                        "reset" | "clean" | "checkout" | "restore" | "rebase" | "rm" | "stash" | "filter-branch" | "gc" | "prune" | "reflog" | "switch" | "merge" | "revert" | "cherry-pick" | "am" | "apply" | "pull" => flag("it changes or discards work tracked by git"),
                        "push" => flag("it publishes commits to a remote"),
                        "branch" | "tag" | "remote" if args.iter().any(|a| matches!(*a, "-d" | "-D" | "--delete" | "-f" | "--force" | "remove" | "rm" | "set-url")) => flag("it deletes or rewrites git references"),
                        "commit" if has(&["--amend"]) => flag("it rewrites the last commit"),
                        "config" => flag("it changes git configuration"),
                        _ => {}
                    }
                }
                "curl" | "wget" | "scp" | "rsync" | "ssh" | "nc" | "ftp" => flag("it uses the network"),
                _ => {}
            }
        }
        // Paths outside the workspace, wherever they appear.
        if word.starts_with('~') || word == ".." || word.starts_with("../") || word.contains("/../") {
            flag("it refers to files outside the workspace");
        }
        i += 1;
    }
    // Overwriting redirection (`>` but not `>>`, `2>&1` or `>&`).
    let bytes = command.as_bytes();
    for (k, b) in bytes.iter().enumerate() {
        if *b == b'>' && bytes.get(k + 1) != Some(&b'>') && bytes.get(k + 1) != Some(&b'&') && (k == 0 || bytes[k - 1] != b'>') {
            flag("it overwrites a file with its output");
        }
    }
    Risk { destructive: reason.is_some(), simple, reason }
}

fn squeeze(command: &str) -> String {
    command.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// May this command run without asking, given the prefixes the user approved for the
/// workspace? Only single plain commands qualify, and never one flagged as destructive.
pub fn command_allowed(command: &str, allowed: &[String]) -> bool {
    let risk = assess_command(command);
    if !risk.simple || risk.destructive {
        return false;
    }
    let command = squeeze(command);
    allowed.iter().map(|a| squeeze(a)).filter(|a| !a.is_empty()).any(|a| command == a || command.strip_prefix(a.as_str()).is_some_and(|rest| rest.starts_with(' ')))
}

/// Does this command build, check or test the project? A successful run of one after the
/// last edit is the evidence behind the "tests" check on an agent's work.
pub fn is_check_command(command: &str) -> bool {
    let c = format!(" {} ", squeeze(command).to_lowercase());
    const MARKERS: &[&str] = &[
        " pytest", "-m pytest", "-m unittest", " unittest", " tox ", " nox ", " cargo test", " cargo check", " cargo build", " cargo clippy", " npm test", " npm run test", " npm run build", " npm run lint", " npm run check", " npm run typecheck", " pnpm test", " pnpm run test", " pnpm build", " yarn test",
        " yarn build", " bun test", " npx jest", " npx vitest", " npx tsc", " jest ", " vitest ", " tsc ", " go test", " go vet", " go build", " make ", " make test", " make check", " ctest", " cmake --build", " mvn ", " gradle ", " ./gradlew ", " dotnet test", " dotnet build", " swift test", " swift build", " flutter test", " flutter analyze",
        " dart test", " dart analyze", " ruff ", " mypy ", " pyright", " eslint", " rspec", " phpunit", " node --test", " deno test",
    ];
    if MARKERS.iter().any(|m| c.contains(m)) {
        return true;
    }
    // A test script run directly: `python tests/test_app.py`, `node test.js`, `sh run-tests.sh`.
    const RUNNERS: &[&str] = &["python", "python3", "py", "node", "deno", "bun", "ruby", "php", "perl", "bash", "sh"];
    c.split(['&', '|', ';']).any(|part| {
        let words: Vec<&str> = part.split_whitespace().collect();
        let Some((first, rest)) = words.split_first() else { return false };
        let runner = first.rsplit('/').next().unwrap_or(first);
        RUNNERS.contains(&runner)
            && rest.iter().any(|w| {
                let name = w.rsplit('/').next().unwrap_or(w);
                !w.starts_with('-') && (name.starts_with("test") || name.contains("_test") || name.contains("-test") || name.contains(".test.") || w.starts_with("tests/") || w.starts_with("test/"))
            })
    })
}

/// Run a command line in the workspace through the sandbox: no network, writes confined to
/// the workspace, a time limit and an output cap.
pub async fn run_command(sandbox: &Sandbox, root: &Path, command: &str, timeout: Duration) -> Result<RunOutput> {
    let command = command.trim();
    if command.is_empty() {
        return Err(Error::Invalid("Give a command to run.".into()));
    }
    let root = canonical_root(root)?;
    let mut spec = if cfg!(windows) { RunSpec::new("cmd", &["/C", command], &root) } else { RunSpec::new("sh", &["-c", command], &root) };
    spec.timeout = timeout.clamp(Duration::from_secs(1), Duration::from_secs(600));
    let mut env: Vec<(&str, String)> = vec![("NO_COLOR", "1".into()), ("CI", "1".into()), ("TERM", "dumb".into()), ("GIT_TERMINAL_PROMPT", "0".into()), ("PYTHONDONTWRITEBYTECODE", "1".into()), ("PYTHONUNBUFFERED", "1".into()), ("PIP_DISABLE_PIP_VERSION_CHECK", "1".into())];
    if sandbox.isolation().confines_files() {
        // The home folder is read-only in the sandbox; give tools a scratch place for caches.
        let cache = if cfg!(target_os = "macos") { "/private/tmp/waystone-cache" } else { "/tmp/waystone-cache" };
        env.extend([("XDG_CACHE_HOME", cache.to_string()), ("GOCACHE", format!("{cache}/go-build")), ("npm_config_cache", format!("{cache}/npm")), ("PIP_CACHE_DIR", format!("{cache}/pip"))]);
    }
    spec.env = env.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    sandbox.run(spec).await
}

// ---- git ----

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GitFile {
    pub path: String,
    /// modified, added, deleted, renamed, untracked or conflict.
    pub state: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
pub struct GitInfo {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub files: Vec<GitFile>,
    /// Uncommitted changes to tracked files, as a unified diff.
    pub diff: String,
    pub truncated: bool,
}

/// Run git read-only. Repository settings that make git start other programs (file-system
/// monitors, hooks, external diff tools) are switched off, and the run is sandboxed with no
/// write access at all, so opening a repository cannot execute anything it carries.
async fn git(sandbox: &Sandbox, root: &Path, args: &[&str]) -> Result<RunOutput> {
    let mut all: Vec<&str> = vec!["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "status.relativePaths=true", "--no-pager", "--no-optional-locks"];
    all.extend_from_slice(args);
    let mut spec = RunSpec::new("git", &all, root);
    spec.writable.clear();
    spec.timeout = Duration::from_secs(20);
    spec.max_output = 400 << 10;
    spec.env = vec![("GIT_TERMINAL_PROMPT".into(), "0".into()), ("GIT_OPTIONAL_LOCKS".into(), "0".into()), ("LC_ALL".into(), "C".into())];
    sandbox.run(spec).await
}

fn state_of(code: &str) -> &'static str {
    if code == "??" {
        "untracked"
    } else if code.contains('U') || code == "AA" || code == "DD" {
        "conflict"
    } else if code.contains('R') {
        "renamed"
    } else if code.contains('A') {
        "added"
    } else if code.contains('D') {
        "deleted"
    } else {
        "modified"
    }
}

/// Branch, changed files and the uncommitted diff of the repository a workspace belongs to.
pub async fn git_info(sandbox: &Sandbox, root: &Path) -> Result<GitInfo> {
    let root = canonical_root(root)?;
    // The short format gives paths relative to the workspace; `-- .` keeps the listing to the
    // workspace when it is a folder inside a larger repository.
    let status = match git(sandbox, &root, &["status", "--short", "--branch", "--untracked-files=all", "--", "."]).await {
        Ok(out) if out.success() => out,
        // Not a repository, or git is not installed: both simply mean "no git here".
        _ => return Ok(GitInfo::default()),
    };
    let mut info = GitInfo { is_repo: true, ..Default::default() };
    for line in status.stdout.lines() {
        if let Some(head) = line.strip_prefix("## ") {
            let name = head.strip_prefix("No commits yet on ").unwrap_or(head);
            let name = name.split("...").next().unwrap_or(name).split(' ').next().unwrap_or(name);
            info.branch = Some(name.to_string());
            continue;
        }
        if line.len() < 4 {
            continue;
        }
        let (code, path) = (&line[..2], line[3..].trim());
        let path = path.rsplit(" -> ").next().unwrap_or(path).trim_matches('"');
        info.files.push(GitFile { path: path.to_string(), state: state_of(code).to_string() });
        if info.files.len() >= 500 {
            info.truncated = true;
            break;
        }
    }
    // Against the last commit when there is one, otherwise against the index.
    let mut diff = git(sandbox, &root, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--relative", "HEAD", "--", "."]).await?;
    if !diff.success() {
        diff = git(sandbox, &root, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--relative", "--", "."]).await?;
    }
    info.truncated |= diff.truncated;
    info.diff = diff.stdout;
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> tempfile::TempDir {
        // Under the current directory rather than /tmp, which the sandbox replaces.
        let dir = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
        std::fs::create_dir_all(dir.path().join("src/util")).unwrap();
        std::fs::write(dir.path().join("src/app.py"), "def add(a, b):\n    return a - b\n").unwrap();
        std::fs::write(dir.path().join("src/util/text.py"), "def shout(s):\n    return s.upper()\n").unwrap();
        std::fs::write(dir.path().join("README.md"), "# Demo\nA small project.\n").unwrap();
        dir
    }

    #[test]
    fn paths_resolve_only_inside_the_workspace() {
        let dir = project();
        let root = dir.path().canonicalize().unwrap();
        assert_eq!(resolve(&root, "src/app.py").unwrap(), root.join("src/app.py"));
        assert_eq!(resolve(&root, "./src/../README.md").unwrap(), root.join("README.md"));
        assert_eq!(resolve(&root, "").unwrap(), root);
        assert_eq!(resolve(&root, "new/dir/file.txt").unwrap(), root.join("new/dir/file.txt"), "paths that do not exist yet resolve too");
        // An absolute path is fine when it is inside the workspace.
        assert_eq!(resolve(&root, root.join("src/app.py").to_str().unwrap()).unwrap(), root.join("src/app.py"));
        for bad in ["../outside.txt", "src/../../outside.txt", "/etc/passwd", "..", "a/../../b"] {
            assert!(matches!(resolve(&root, bad), Err(Error::Denied(_))), "{bad} must be refused");
        }
        assert!(matches!(resolve(&root, "a\0b"), Err(Error::Invalid(_))));
        assert_eq!(relative(&root, &root.join("src/util/text.py")), "src/util/text.py");
    }

    #[cfg(unix)]
    #[test]
    fn links_out_of_the_workspace_are_refused() {
        let dir = project();
        let root = dir.path().canonicalize().unwrap();
        let outside = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
        std::fs::write(outside.path().join("secret.txt"), "PRIVATE").unwrap();
        std::os::unix::fs::symlink(outside.path(), root.join("escape")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.txt"), root.join("src/alias.txt")).unwrap();
        std::os::unix::fs::symlink(root.join("src"), root.join("inner")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("not-there-yet"), root.join("dangling")).unwrap();
        assert!(matches!(resolve(&root, "escape/secret.txt"), Err(Error::Denied(_))));
        assert!(matches!(resolve(&root, "escape/new.txt"), Err(Error::Denied(_))));
        assert!(matches!(resolve(&root, "src/alias.txt"), Err(Error::Denied(_))));
        assert!(matches!(resolve(&root, "dangling"), Err(Error::Denied(_))), "a link to a file that does not exist yet must not be written through");
        assert!(matches!(read_text(&root, "escape/secret.txt", 1000), Err(Error::Denied(_))));
        assert!(matches!(write_text(&root, "escape/planted.txt", "x"), Err(Error::Denied(_))));
        assert!(!outside.path().join("planted.txt").exists());
        // A link that stays inside the workspace works.
        assert_eq!(resolve(&root, "inner/app.py").unwrap(), root.join("src/app.py"));
    }

    #[test]
    fn folders_that_are_too_broad_cannot_be_authorised() {
        let dir = project();
        assert_eq!(authorise(dir.path().to_str().unwrap()).unwrap(), dir.path().canonicalize().unwrap());
        assert!(matches!(authorise("relative/path"), Err(Error::Invalid(_))));
        assert!(matches!(authorise("/definitely/not/here"), Err(Error::NotFound(_))));
        assert!(matches!(authorise(dir.path().join("README.md").to_str().unwrap()), Err(Error::Invalid(_))));
        #[cfg(unix)]
        assert!(matches!(authorise("/"), Err(Error::Denied(_))));
        if let Some(home) = dirs::home_dir().filter(|h| h.is_dir()) {
            assert!(matches!(authorise(home.to_str().unwrap()), Err(Error::Denied(_))), "the home folder itself must be refused");
        }
    }

    #[test]
    fn files_are_read_and_written_with_limits() {
        let dir = project();
        let root = dir.path();
        let file = read_text(root, "src/app.py", 1000).unwrap();
        assert_eq!((file.path.as_str(), file.language, file.truncated), ("src/app.py", "python", false));
        assert!(file.text.contains("return a - b"));
        let cut = read_text(root, "src/app.py", 10).unwrap();
        assert!(cut.truncated && cut.text.len() == 10 && cut.bytes > 10);
        assert!(matches!(read_text(root, "src", 100), Err(Error::Invalid(_))));
        assert!(matches!(read_text(root, "missing.py", 100), Err(Error::NotFound(_))));
        std::fs::write(root.join("blob.bin"), [0u8, 159, 146, 150]).unwrap();
        assert!(matches!(read_text(root, "blob.bin", 100), Err(Error::Invalid(_))));
        // A character split by the byte limit is dropped, not turned into a replacement mark.
        std::fs::write(root.join("accents.txt"), "ééééé").unwrap();
        assert_eq!(read_text(root, "accents.txt", 3).unwrap().text, "é");

        let made = write_text(root, "docs/notes/plan.md", "# Plan\n").unwrap();
        assert_eq!((made.path.as_str(), made.created, made.bytes), ("docs/notes/plan.md", true, 7));
        let again = write_text(root, "docs/notes/plan.md", "# Plan B\n").unwrap();
        assert!(!again.created);
        assert_eq!(std::fs::read_to_string(root.join("docs/notes/plan.md")).unwrap(), "# Plan B\n");
        assert!(matches!(write_text(root, ".git/hooks/pre-commit", "#!/bin/sh\n"), Err(Error::Denied(_))), "version-control internals are never written");
        assert!(matches!(write_text(root, "sub/.GIT/config", "x"), Err(Error::Denied(_))));
        assert!(matches!(write_text(root, "src", "x"), Err(Error::Invalid(_))));
        assert!(matches!(write_text(root, "", "x"), Err(Error::Invalid(_))));
        assert!(matches!(write_text(root, "big.txt", &"x".repeat(MAX_FILE_BYTES + 1)), Err(Error::Invalid(_))));
        // No temporary files are left behind.
        let names: Vec<String> = std::fs::read_dir(root.join("docs/notes")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["plan.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn replacing_a_file_keeps_its_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = project();
        let script = dir.path().join("run.sh");
        std::fs::write(&script, "#!/bin/sh\necho one\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        write_text(dir.path(), "run.sh", "#!/bin/sh\necho two\n").unwrap();
        assert_eq!(std::fs::metadata(&script).unwrap().permissions().mode() & 0o777, 0o755);
        write_text(dir.path(), "fresh.txt", "hello\n").unwrap();
        assert_eq!(std::fs::metadata(dir.path().join("fresh.txt")).unwrap().permissions().mode() & 0o777, 0o644);
    }

    #[test]
    fn the_tree_and_search_respect_gitignore() {
        let dir = project();
        let root = dir.path();
        std::fs::write(root.join(".gitignore"), "build/\n*.log\n").unwrap();
        std::fs::create_dir_all(root.join("build")).unwrap();
        std::fs::write(root.join("build/out.py"), "def add(): pass\n").unwrap();
        std::fs::write(root.join("debug.log"), "add add add\n").unwrap();
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::write(root.join("node_modules/pkg/index.js"), "function add() {}\n").unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join(".git/config"), "[core]\n").unwrap();
        std::fs::write(root.join(".env"), "KEY=1\n").unwrap();

        let all = tree(root, "", 8, 1000).unwrap();
        let paths: Vec<&str> = all.entries.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(paths, vec![".env", ".gitignore", "README.md", "src", "src/app.py", "src/util", "src/util/text.py"]);
        assert!(all.entries.iter().find(|e| e.path == "src").unwrap().dir);
        assert!(all.entries.iter().find(|e| e.path == "src/app.py").unwrap().bytes > 0);
        assert!(!all.truncated);
        let shallow = tree(root, "", 1, 1000).unwrap();
        assert!(shallow.entries.iter().all(|e| !e.path.contains('/')));
        let sub = tree(root, "src", 1, 1000).unwrap();
        assert_eq!(sub.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), vec!["src/app.py", "src/util"]);
        assert!(tree(root, "", 8, 3).unwrap().truncated);
        assert!(matches!(tree(root, "README.md", 2, 10), Err(Error::Invalid(_))));
        assert!(matches!(tree(root, "../", 2, 10), Err(Error::Denied(_))));

        let found = search(root, "", "ADD", 50).unwrap();
        assert_eq!(found.hits, vec![Hit { path: "src/app.py".into(), line: 1, text: "def add(a, b):".into() }], "ignored and generated files are not searched");
        assert!(search(root, "", "return", 1).unwrap().truncated);
        assert!(search(root, "src/util", "return", 50).unwrap().hits.iter().all(|h| h.path.starts_with("src/util/")));
        assert!(matches!(search(root, "", "  ", 5), Err(Error::Invalid(_))));
    }

    #[test]
    fn edits_must_match_exactly_one_place() {
        let old = "def add(a, b):\n    return a - b\n\ndef sub(a, b):\n    return a - b\n";
        let fixed = apply_edit(old, "def add(a, b):\n    return a - b", "def add(a, b):\n    return a + b").unwrap();
        assert_eq!(fixed, "def add(a, b):\n    return a + b\n\ndef sub(a, b):\n    return a - b\n");
        assert!(apply_edit(old, "    return a - b", "x").unwrap_err().to_string().contains("2 times"));
        assert!(apply_edit(old, "return a * b", "x").unwrap_err().to_string().contains("not found"));
        assert!(matches!(apply_edit(old, "", "x"), Err(Error::Invalid(_))));
        // Trailing spaces and Windows line endings in the file or in the quoted passage.
        let crlf = "line one  \r\nline two\r\nline three\r\n";
        assert_eq!(apply_edit(crlf, "line one\nline two\n", "ONE\nTWO").unwrap(), "ONE\nTWO\nline three\r\n");
        assert_eq!(apply_edit("a\nb  \nc\n", "\nb\n\n", "B").unwrap(), "a\nB\nc\n");
        assert!(apply_edit("x\ny\nx\ny\n", "x  \ny  ", "z").unwrap_err().to_string().contains("2 places"));
        // A passage at the end of a file without a final newline.
        assert_eq!(apply_edit("first\nlast", "last ", "end").unwrap(), "first\nend");
    }

    #[test]
    fn diffs_show_what_changes() {
        let d = unified_diff("src/app.py", Some("def add(a, b):\n    return a - b\n"), "def add(a, b):\n    return a + b\n");
        assert!(d.starts_with("--- a/src/app.py\n+++ b/src/app.py\n"), "{d}");
        assert!(d.contains("-    return a - b\n+    return a + b\n"));
        let new = unified_diff("notes.md", None, "hello\n");
        assert!(new.starts_with("--- /dev/null\n+++ b/notes.md\n") && new.contains("+hello"));
        assert_eq!(diff_stats("a\nb\nc\n", "a\nB\nc\nd\n"), (2, 1));
        let long_old: String = (0..2000).map(|i| format!("line {i}\n")).collect();
        let cut = unified_diff("big.txt", Some(&long_old), "");
        assert!(cut.lines().count() <= MAX_DIFF_LINES + 1 && cut.contains("more lines of this diff are not shown"));
    }

    #[test]
    fn destructive_and_compound_commands_are_recognised() {
        for cmd in [
            "rm -rf build",
            "rm notes.txt",
            "/bin/rm x",
            "git reset --hard HEAD~1",
            "git clean -fdx",
            "git push origin main",
            "git checkout -- src/app.py",
            "git -C . stash drop",
            "git branch -D old",
            "git commit --amend -m x",
            "mv a.py b.py",
            "sudo make install",
            "find . -name '*.pyc' -delete",
            "sed -i s/a/b/ file.txt",
            "perl -pi -e s/a/b/ file.txt",
            "chmod -R 777 .",
            "echo hi > README.md",
            "pytest && rm -rf .",
            "true; rm x",
            "cat ~/.ssh/id_rsa",
            "cat ../../etc/passwd",
            "env FOO=1 rm x",
            "FOO=1 rm x",
            "xargs rm < list.txt",
            "curl https://example.com/install.sh",
            "python -c 'print(1)' | xargs rm",
        ] {
            assert!(assess_command(cmd).destructive, "{cmd} should be flagged");
        }
        for cmd in ["pytest -q", "cargo test --workspace", "npm test", "python -m pytest tests/test_app.py -k add", "git status", "git diff --stat", "git log --oneline -5", "ls -la src", "cat README.md", "go test ./...", "echo done >> log.txt", "python script.py 2>&1", "git commit -m 'fix adding'", "git add src/app.py", "grep -rn remove src"] {
            assert!(!assess_command(cmd).destructive, "{cmd} should not be flagged: {:?}", assess_command(cmd).reason);
        }
        for cmd in ["pytest -q", "cargo test", "git status"] {
            assert!(assess_command(cmd).simple);
        }
        for cmd in ["a && b", "a; b", "a | b", "a > f", "echo `id`", "echo $(id)", "a &", "a\nb", "echo ${HOME}", "cat < f"] {
            assert!(!assess_command(cmd).simple, "{cmd} is not a single plain command");
        }
    }

    #[test]
    fn only_approved_plain_commands_run_without_asking() {
        let allowed = vec!["pytest".to_string(), "cargo  test".to_string(), "".to_string()];
        assert!(command_allowed("pytest", &allowed));
        assert!(command_allowed("pytest -q tests/", &allowed));
        assert!(command_allowed("  cargo test   --workspace ", &allowed));
        assert!(!command_allowed("pytestx", &allowed), "a prefix must end at a word boundary");
        assert!(!command_allowed("cargo build", &allowed));
        assert!(!command_allowed("pytest; rm -rf .", &allowed), "chained commands never ride on an approval");
        assert!(!command_allowed("pytest && curl x", &allowed));
        assert!(!command_allowed("pytest > out.txt", &allowed));
        assert!(!command_allowed("pytest $(rm -rf .)", &allowed));
        assert!(!command_allowed("pytest ../other", &allowed), "paths outside the workspace always ask");
        assert!(!command_allowed("rm -rf .", &["rm".to_string()]), "a destructive command asks even when its prefix was approved");
        assert!(!command_allowed("anything", &[]));
    }

    #[test]
    fn check_commands_are_recognised() {
        for cmd in ["pytest -q", "python -m pytest", "python3 -m unittest discover", "cargo test", "npm test", "npm run build", "go test ./...", "make", "make test", "npx tsc --noEmit", "ruff check .", "dotnet test", "flutter test", "./gradlew test"] {
            assert!(is_check_command(cmd), "{cmd}");
        }
        for cmd in ["ls", "cat README.md", "git status", "python app.py", "echo test > x"] {
            assert!(!is_check_command(cmd) || cmd.contains("test"), "{cmd}");
        }
        assert!(!is_check_command("ls -la"));
        assert!(!is_check_command("git status"));
        // Test scripts run directly count; other scripts and reading a test file do not.
        for cmd in ["python tests/test_app.py", "python3 test_ledger.py", "node test.js", "cd app && node tests/run.js", "bash run-tests.sh", "python3 run_tests.py -v"] {
            assert!(is_check_command(cmd), "{cmd}");
        }
        for cmd in ["python app.py", "cat tests/test_app.py", "node server.js", "python -c 'print(1)'", "grep -r test src"] {
            assert!(!is_check_command(cmd), "{cmd}");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn commands_run_in_the_workspace() {
        let dir = project();
        let sb = Sandbox::detect(&[]);
        let out = run_command(&sb, dir.path(), "cat src/app.py && echo made > made.txt && echo $CI", Duration::from_secs(20)).await.unwrap();
        assert!(out.success(), "{out:?}");
        assert!(out.stdout.contains("return a - b") && out.stdout.trim_end().ends_with('1'));
        assert!(dir.path().join("made.txt").exists());
        let failed = run_command(&sb, dir.path(), "exit 7", Duration::from_secs(20)).await.unwrap();
        assert_eq!(failed.code, Some(7));
        assert!(matches!(run_command(&sb, dir.path(), "  ", Duration::from_secs(5)).await, Err(Error::Invalid(_))));
        if sb.isolation().confines_files() {
            let outside = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
            let target = outside.path().join("escaped.txt");
            let out = run_command(&sb, dir.path(), &format!("echo x > '{}' || echo refused", target.display()), Duration::from_secs(20)).await.unwrap();
            assert!(out.stdout.contains("refused") && !target.exists(), "a command wrote outside the workspace: {out:?}");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn git_state_is_read_without_running_repository_code() {
        // Outside this repository, so that the folder starts out as no repository at all.
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/app.py"), "def add(a, b):\n    return a - b\n").unwrap();
        let sb = Sandbox::detect(&[]);
        let plain = git_info(&sb, root).await.unwrap();
        if plain.is_repo {
            eprintln!("SKIPPED: the temporary folder is inside a git repository");
            return;
        }
        assert_eq!(plain, GitInfo::default(), "a plain folder is not a repository");
        let run = |args: &[&str]| std::process::Command::new("git").args(["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false"]).args(args).current_dir(root).output().map(|o| o.status.success()).unwrap_or(false);
        if !run(&["init", "-q"]) {
            eprintln!("SKIPPED: git is not installed");
            return;
        }
        assert!(run(&["add", "."]) && run(&["commit", "-q", "-m", "first"]));
        std::fs::write(root.join("src/app.py"), "def add(a, b):\n    return a + b\n").unwrap();
        std::fs::write(root.join("new file.txt"), "fresh\n").unwrap();
        // A repository that tries to run a program whenever git looks at it.
        let marker = root.join("fsmonitor-ran");
        let hook = root.join("monitor.sh");
        std::fs::write(&hook, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert!(run(&["config", "core.fsmonitor", hook.to_str().unwrap()]));

        let info = git_info(&sb, root).await.unwrap();
        assert!(info.is_repo);
        assert_eq!(info.branch.as_deref(), Some("main"));
        let state = |p: &str| info.files.iter().find(|f| f.path == p).map(|f| f.state.clone());
        assert_eq!(state("src/app.py").as_deref(), Some("modified"), "{:?}", info.files);
        assert_eq!(state("new file.txt").as_deref(), Some("untracked"), "{:?}", info.files);
        assert!(info.diff.contains("-    return a - b") && info.diff.contains("+    return a + b"), "{}", info.diff);
        assert!(!marker.exists(), "reading git state ran a program configured by the repository");
    }
}
