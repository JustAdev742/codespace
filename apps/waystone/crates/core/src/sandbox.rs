//! Running programs with limits.
//!
//! Two things run other programs on the user's behalf: Assay (which executes model-written code
//! to check it) and the Code Studio tools (which run the user's tests and builds). Both go
//! through this module, which applies the strongest isolation the platform offers:
//!
//! | Platform | Isolation | Network | File writes | Secrets |
//! |---|---|---|---|---|
//! | Linux with bubblewrap | namespaces | off unless allowed | only the listed folders | credential folders hidden |
//! | Linux without it | network namespace if permitted | off unless allowed | not confined | not hidden |
//! | macOS | Seatbelt profile | off unless allowed | only the listed folders | credential folders hidden |
//! | Windows | none yet | not confined | not confined | not hidden |
//!
//! Every run also gets a wall-clock timeout, an output cap and resource limits where the OS
//! supports them. Callers must check [`Sandbox::isolation`]: where it is [`Isolation::None`],
//! model-written code is never executed automatically and every command needs the user's
//! explicit approval. A sandbox limits damage; it is not a reason to skip approval.

use crate::error::{Error, Result};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Isolation {
    /// Linux namespaces via bubblewrap: no network, read-only file system except listed folders.
    Bubblewrap,
    /// macOS Seatbelt profile via sandbox-exec.
    Seatbelt,
    /// Linux network namespace only: no network, but files are not confined.
    NetworkOnly,
    /// No isolation available: limits and timeouts only.
    None,
}

impl Isolation {
    /// True when the file system is confined, so model-written code may be run for checking.
    pub fn confines_files(self) -> bool {
        matches!(self, Isolation::Bubblewrap | Isolation::Seatbelt)
    }

    pub fn describe(self) -> &'static str {
        match self {
            Isolation::Bubblewrap => "Sandboxed with bubblewrap: no network, writes limited to the workspace, credential folders hidden.",
            Isolation::Seatbelt => "Sandboxed with the macOS Seatbelt: no network, writes limited to the workspace, credential folders hidden.",
            Isolation::NetworkOnly => "Partly sandboxed: no network, but file access is not confined. Install bubblewrap for full isolation.",
            Isolation::None => "Not sandboxed on this platform: every command needs your approval and runs with your permissions.",
        }
    }
}

#[derive(Debug, Clone)]
pub struct RunSpec {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    /// Folders the program may write to. Everything else is read-only where isolation allows.
    pub writable: Vec<PathBuf>,
    pub network: bool,
    pub timeout: Duration,
    /// Address-space limit in MiB (Unix). `None` for toolchains that reserve large address
    /// ranges (Node, Java, Go), which fail under such a limit.
    pub memory_mb: Option<u64>,
    pub max_output: usize,
    pub env: Vec<(String, String)>,
    pub stdin: Option<String>,
}

impl RunSpec {
    pub fn new(program: impl Into<String>, args: &[&str], cwd: impl Into<PathBuf>) -> Self {
        let cwd = cwd.into();
        RunSpec {
            program: program.into(),
            args: args.iter().map(|a| a.to_string()).collect(),
            writable: vec![cwd.clone()],
            cwd,
            network: false,
            timeout: Duration::from_secs(60),
            memory_mb: None,
            max_output: 256 << 10,
            env: Vec::new(),
            stdin: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct RunOutput {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub truncated: bool,
    pub duration_ms: u64,
    pub isolation: Isolation,
}

impl RunOutput {
    pub fn success(&self) -> bool {
        self.code == Some(0) && !self.timed_out
    }

    /// Output as one block for showing to a model or a person: stdout, then stderr.
    pub fn combined(&self, max_chars: usize) -> String {
        let mut s = String::new();
        if !self.stdout.trim().is_empty() {
            s.push_str(self.stdout.trim_end());
        }
        if !self.stderr.trim().is_empty() {
            if !s.is_empty() {
                s.push('\n');
            }
            s.push_str(self.stderr.trim_end());
        }
        if self.timed_out {
            s.push_str("\n[stopped: time limit reached]");
        }
        // Keep the end of long output: errors and test summaries are printed last.
        let n = s.chars().count();
        if n > max_chars {
            let tail: String = s.chars().skip(n - max_chars).collect();
            return format!("[… {} characters omitted …]\n{}", n - max_chars, tail);
        }
        s
    }
}

#[derive(Debug, Clone)]
pub struct Sandbox {
    isolation: Isolation,
    /// Folders whose contents are hidden from sandboxed programs (credentials, Waystone's data).
    hidden: Vec<PathBuf>,
}

/// Credential locations that sandboxed programs have no business reading.
fn default_hidden() -> Vec<PathBuf> {
    let Some(home) = dirs::home_dir() else { return Vec::new() };
    [".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".netrc", ".npmrc", ".pypirc", ".git-credentials", ".config/gh", ".config/gcloud", ".config/git/credentials", ".mozilla", ".config/google-chrome", ".config/chromium", ".password-store", "Library/Keychains", "Library/Cookies"]
        .iter()
        .map(|p| home.join(p))
        .collect()
}

fn probe(program: &str, args: &[&str]) -> bool {
    std::process::Command::new(program).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
}

impl Sandbox {
    /// Detect the strongest isolation that actually works on this machine by trying it.
    pub fn detect(extra_hidden: &[PathBuf]) -> Sandbox {
        let mut hidden = default_hidden();
        hidden.extend(extra_hidden.iter().cloned());
        let isolation = if cfg!(target_os = "linux") {
            if probe("bwrap", &["--unshare-all", "--die-with-parent", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--", "true"]) {
                Isolation::Bubblewrap
            } else if probe("unshare", &["-rn", "--", "true"]) {
                Isolation::NetworkOnly
            } else {
                Isolation::None
            }
        } else if cfg!(target_os = "macos") {
            if probe("sandbox-exec", &["-p", "(version 1)(allow default)", "true"]) { Isolation::Seatbelt } else { Isolation::None }
        } else {
            Isolation::None
        };
        Sandbox { isolation, hidden }
    }

    /// A sandbox that applies only limits and timeouts (for tests of the fallback path).
    pub fn unisolated() -> Sandbox {
        Sandbox { isolation: Isolation::None, hidden: Vec::new() }
    }

    pub fn isolation(&self) -> Isolation {
        self.isolation
    }

    fn seatbelt_profile(&self, spec: &RunSpec) -> String {
        let q = |p: &Path| p.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"");
        let mut s = String::from("(version 1)(allow default)");
        if !spec.network {
            s.push_str("(deny network*)");
        }
        s.push_str("(deny file-write*)(allow file-write* (literal \"/dev/null\") (literal \"/dev/tty\") (subpath \"/private/tmp\") (subpath \"/private/var/folders\")");
        for w in &spec.writable {
            s.push_str(&format!(" (subpath \"{}\")", q(w)));
        }
        s.push(')');
        for h in &self.hidden {
            s.push_str(&format!("(deny file-read* (subpath \"{}\"))", q(h)));
        }
        s
    }

    fn command(&self, spec: &RunSpec) -> tokio::process::Command {
        let mut cmd;
        match self.isolation {
            Isolation::Bubblewrap => {
                cmd = tokio::process::Command::new("bwrap");
                cmd.args(["--die-with-parent", "--new-session", "--unshare-user-try", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-cgroup-try"]);
                if !spec.network {
                    cmd.arg("--unshare-net");
                }
                cmd.args(["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"]);
                for h in &self.hidden {
                    if h.is_dir() {
                        cmd.arg("--tmpfs").arg(h);
                    } else if h.is_file() {
                        cmd.arg("--ro-bind").arg("/dev/null").arg(h);
                    }
                }
                // The working folder must exist inside the sandbox even when it sits under a
                // path that was replaced above (such as /tmp) and nothing is writable.
                if !spec.writable.iter().any(|w| spec.cwd.starts_with(w)) {
                    cmd.arg("--ro-bind").arg(&spec.cwd).arg(&spec.cwd);
                }
                for w in &spec.writable {
                    cmd.arg("--bind").arg(w).arg(w);
                }
                cmd.arg("--chdir").arg(&spec.cwd).arg("--").arg(&spec.program).args(&spec.args);
            }
            Isolation::Seatbelt => {
                cmd = tokio::process::Command::new("sandbox-exec");
                cmd.arg("-p").arg(self.seatbelt_profile(spec)).arg(&spec.program).args(&spec.args);
                cmd.current_dir(&spec.cwd);
            }
            Isolation::NetworkOnly if !spec.network => {
                cmd = tokio::process::Command::new("unshare");
                cmd.args(["-rn", "--"]).arg(&spec.program).args(&spec.args);
                cmd.current_dir(&spec.cwd);
            }
            _ => {
                cmd = tokio::process::Command::new(&spec.program);
                cmd.args(&spec.args);
                cmd.current_dir(&spec.cwd);
            }
        }
        cmd
    }

    /// Run a program to completion (or until its time limit) and capture its output.
    pub async fn run(&self, spec: RunSpec) -> Result<RunOutput> {
        if !spec.cwd.is_dir() {
            return Err(Error::Invalid(format!("{} is not a folder", spec.cwd.display())));
        }
        let mut cmd = self.command(&spec);
        // Start from a minimal environment so tokens in the user's shell do not leak into runs.
        cmd.env_clear();
        for key in ["PATH", "HOME", "LANG", "LC_ALL", "TERM", "TMPDIR", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "CARGO_HOME", "RUSTUP_HOME", "GOPATH", "JAVA_HOME", "PYENV_ROOT", "NVM_DIR", "VIRTUAL_ENV"] {
            if let Some(v) = std::env::var_os(key) {
                cmd.env(key, v);
            }
        }
        for (k, v) in &spec.env {
            cmd.env(k, v);
        }
        cmd.stdin(if spec.stdin.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        #[cfg(unix)]
        {
            let mem = spec.memory_mb;
            let cpu_secs = spec.timeout.as_secs() + 5;
            // SAFETY: only async-signal-safe libc calls between fork and exec.
            unsafe {
                cmd.pre_exec(move || {
                    libc::setsid();
                    let set = |res, val: u64| {
                        let lim = libc::rlimit { rlim_cur: val as libc::rlim_t, rlim_max: val as libc::rlim_t };
                        libc::setrlimit(res, &lim);
                    };
                    set(libc::RLIMIT_CORE, 0);
                    set(libc::RLIMIT_CPU, cpu_secs.saturating_mul(8)); // CPU seconds across threads
                    set(libc::RLIMIT_FSIZE, 256 << 20);
                    if let Some(mb) = mem {
                        set(libc::RLIMIT_AS, mb << 20);
                    }
                    Ok(())
                });
            }
        }
        let started = Instant::now();
        let mut child = cmd.spawn().map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => Error::NotFound(format!("the program `{}` is not installed", spec.program)),
            _ => Error::Io(e),
        })?;
        if let (Some(mut stdin), Some(input)) = (child.stdin.take(), spec.stdin.clone()) {
            tokio::spawn(async move {
                let _ = stdin.write_all(input.as_bytes()).await;
            });
        }
        let cap = spec.max_output;
        let read = |stream: Option<Box<dyn tokio::io::AsyncRead + Send + Unpin>>| async move {
            let mut out = Vec::new();
            let mut truncated = false;
            if let Some(mut s) = stream {
                let mut buf = [0u8; 8192];
                loop {
                    match s.read(&mut buf).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            if out.len() < cap {
                                let take = n.min(cap - out.len());
                                out.extend_from_slice(&buf[..take]);
                                truncated |= take < n;
                            } else {
                                truncated = true; // keep draining so the child is not blocked
                            }
                        }
                    }
                }
            }
            (String::from_utf8_lossy(&out).into_owned(), truncated)
        };
        let out_task = tokio::spawn(read(child.stdout.take().map(|s| Box::new(s) as _)));
        let err_task = tokio::spawn(read(child.stderr.take().map(|s| Box::new(s) as _)));
        let pid = child.id();
        let (status, timed_out) = match tokio::time::timeout(spec.timeout, child.wait()).await {
            Ok(s) => {
                // Anything the program left running in its session is stopped with it.
                #[cfg(unix)]
                if let Some(pid) = pid {
                    // SAFETY: signal the session we created with setsid; the leader has exited.
                    unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
                }
                (s.ok(), false)
            }
            Err(_) => {
                #[cfg(unix)]
                if let Some(pid) = pid {
                    // SAFETY: signal the whole session we created with setsid.
                    unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
                }
                let _ = pid;
                let _ = child.start_kill();
                (child.wait().await.ok(), true)
            }
        };
        let (stdout, t1) = tokio::time::timeout(Duration::from_secs(2), out_task).await.ok().and_then(|r| r.ok()).unwrap_or_default();
        let (stderr, t2) = tokio::time::timeout(Duration::from_secs(2), err_task).await.ok().and_then(|r| r.ok()).unwrap_or_default();
        Ok(RunOutput {
            code: status.and_then(|s| s.code()),
            stdout,
            stderr,
            timed_out,
            truncated: t1 || t2,
            duration_ms: started.elapsed().as_millis() as u64,
            isolation: self.isolation,
        })
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn sh(script: &str, cwd: &Path) -> RunSpec {
        RunSpec::new("sh", &["-c", script], cwd)
    }

    #[tokio::test]
    async fn captures_output_exit_code_and_stdin() {
        let dir = tempfile::tempdir().unwrap();
        let sb = Sandbox::detect(&[]);
        let out = sb.run(sh("echo out; echo err >&2; exit 3", dir.path())).await.unwrap();
        assert_eq!((out.code, out.stdout.trim(), out.stderr.trim()), (Some(3), "out", "err"));
        assert!(!out.success());
        assert_eq!(out.combined(100), "out\nerr");
        let mut spec = sh("cat", dir.path());
        spec.stdin = Some("fed through stdin".into());
        assert_eq!(sb.run(spec).await.unwrap().stdout, "fed through stdin");
        assert!(matches!(sb.run(RunSpec::new("definitely-not-a-program-xyz", &[], dir.path())).await, Err(Error::NotFound(_)) | Ok(RunOutput { code: Some(_), .. })));
    }

    #[tokio::test]
    async fn enforces_time_limit_and_output_cap() {
        let dir = tempfile::tempdir().unwrap();
        let sb = Sandbox::detect(&[]);
        let mut spec = sh("sleep 30", dir.path());
        spec.timeout = Duration::from_millis(400);
        let started = Instant::now();
        let out = sb.run(spec).await.unwrap();
        assert!(out.timed_out && !out.success());
        assert!(started.elapsed() < Duration::from_secs(8), "the run must be killed at the time limit");
        let mut spec = sh("yes abcdefgh | head -c 2000000", dir.path());
        spec.max_output = 10_000;
        let out = sb.run(spec).await.unwrap();
        assert!(out.truncated);
        assert_eq!(out.stdout.len(), 10_000);
    }

    #[tokio::test]
    async fn environment_is_minimal() {
        let dir = tempfile::tempdir().unwrap();
        // SAFETY: test-only mutation of this process's environment.
        unsafe { std::env::set_var("WAYSTONE_TEST_SECRET_TOKEN", "hunter2") };
        let out = Sandbox::detect(&[]).run(sh("env", dir.path())).await.unwrap();
        assert!(!out.stdout.contains("hunter2"), "secrets in the parent environment must not reach sandboxed programs");
        assert!(out.stdout.contains("PATH="));
    }

    #[tokio::test]
    async fn full_isolation_blocks_network_outside_writes_and_secrets() {
        let sb_dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
        let secret_dir = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
        std::fs::write(secret_dir.path().join("key"), "PRIVATE").unwrap();
        let sb = Sandbox::detect(&[secret_dir.path().to_path_buf()]);
        if !sb.isolation().confines_files() {
            eprintln!("SKIPPED: no file-confining sandbox on this machine ({:?})", sb.isolation());
            return;
        }
        // Writes inside the workspace succeed; writes outside fail.
        let target = outside.path().join("escape.txt");
        let out = sb.run(sh(&format!("echo ok > inside.txt && cat inside.txt; echo x > '{}' 2>/dev/null || echo blocked", target.display()), sb_dir.path())).await.unwrap();
        assert_eq!(out.stdout.trim(), "ok\nblocked", "stderr: {}", out.stderr);
        assert!(sb_dir.path().join("inside.txt").exists());
        assert!(!target.exists(), "a sandboxed program wrote outside its workspace");
        // Hidden folders appear empty.
        let out = sb.run(sh(&format!("cat '{}' 2>/dev/null || echo hidden", secret_dir.path().join("key").display()), sb_dir.path())).await.unwrap();
        assert_eq!(out.stdout.trim(), "hidden");
        // No network: not even loopback services of the host are reachable.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let py = format!("import socket,sys\ns=socket.socket()\ns.settimeout(2)\ntry:\n    s.connect(('127.0.0.1',{port}))\n    print('connected')\nexcept Exception as e:\n    print('no network')");
        let out = sb.run(RunSpec::new("python3", &["-c", &py], sb_dir.path())).await.unwrap();
        assert_eq!(out.stdout.trim(), "no network", "stderr: {}", out.stderr);
        // With network explicitly allowed the same connection works.
        let mut spec = RunSpec::new("python3", &["-c", &py], sb_dir.path());
        spec.network = true;
        assert_eq!(sb.run(spec).await.unwrap().stdout.trim(), "connected");
    }

    #[tokio::test]
    async fn memory_limit_stops_a_runaway_program() {
        let dir = tempfile::tempdir().unwrap();
        let sb = Sandbox::detect(&[]);
        let mut spec = RunSpec::new("python3", &["-c", "x = bytearray(900 * 1024 * 1024); print('allocated')"], dir.path());
        spec.memory_mb = Some(300);
        let out = sb.run(spec).await.unwrap();
        assert!(!out.success() && !out.stdout.contains("allocated"), "{out:?}");
    }

    #[test]
    fn seatbelt_profile_denies_network_and_outside_writes() {
        let sb = Sandbox { isolation: Isolation::Seatbelt, hidden: vec![PathBuf::from("/Users/me/.ssh")] };
        let spec = RunSpec::new("true", &[], "/Users/me/proj");
        let p = sb.seatbelt_profile(&spec);
        assert!(p.contains("(deny network*)") && p.contains("(deny file-write*)"));
        assert!(p.contains("(subpath \"/Users/me/proj\")"));
        assert!(p.contains("(deny file-read* (subpath \"/Users/me/.ssh\"))"));
        let mut net = spec.clone();
        net.network = true;
        assert!(!sb.seatbelt_profile(&net).contains("deny network"));
    }
}
