//! Checking code by running it.
//!
//! Model-written code is extracted from a reply and executed, with tests, inside the sandbox:
//! a throwaway folder, no network, memory and time limits. Without a file-confining sandbox
//! (see [`crate::sandbox`]) nothing is executed and the check reports "not run" instead.

use crate::error::{Error, Result};
use crate::sandbox::{RunSpec, Sandbox};
use regex::Regex;
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodeBlock {
    /// Language tag of the fence, lower-cased ("" when the fence had none).
    pub lang: String,
    pub code: String,
}

fn fence_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)```([A-Za-z0-9_+-]*)[ \t]*\n(.*?)```").unwrap())
}

/// All fenced code blocks in a reply, in order.
pub fn extract_blocks(text: &str) -> Vec<CodeBlock> {
    fence_re().captures_iter(text).map(|c| CodeBlock { lang: c[1].to_lowercase(), code: c[2].to_string() }).collect()
}

/// The code a reply most plausibly means: the longest block in the wanted language, else the
/// longest block of any language, else the whole text (some models answer with bare code).
pub fn extract_code(text: &str, lang: &str) -> String {
    let blocks = extract_blocks(text);
    if blocks.is_empty() {
        return text.to_string();
    }
    let wanted = |tag: &str| match lang {
        "python" => matches!(tag, "python" | "py" | "python3"),
        "javascript" => matches!(tag, "javascript" | "js" | "node"),
        other => tag == other,
    };
    let preferred: Vec<&CodeBlock> = blocks.iter().filter(|b| wanted(&b.lang)).collect();
    let pool: Vec<&CodeBlock> = if preferred.is_empty() { blocks.iter().collect() } else { preferred };
    // The first of the longest blocks, measured in characters.
    let mut best = pool[0];
    for b in &pool[1..] {
        if b.code.chars().count() > best.code.chars().count() {
            best = b;
        }
    }
    best.code.clone()
}

/// Guess the language a request is about, from its fences and wording.
pub fn guess_language(text: &str) -> Option<&'static str> {
    let low = text.to_lowercase();
    for b in extract_blocks(text) {
        match b.lang.as_str() {
            "python" | "py" | "python3" => return Some("python"),
            "javascript" | "js" | "node" | "jsx" => return Some("javascript"),
            "typescript" | "ts" | "tsx" => return Some("typescript"),
            "rust" | "rs" => return Some("rust"),
            _ => {}
        }
    }
    let has = |w: &str| low.contains(w);
    if has("python") || has("def ") || has("pytest") || has(".py") {
        Some("python")
    } else if has("typescript") {
        Some("typescript")
    } else if has("javascript") || has("node.js") || has("function ") && has("=>") {
        Some("javascript")
    } else if has("rust") || has("fn ") && has("-> ") {
        Some("rust")
    } else {
        None
    }
}

#[derive(Debug, Clone)]
pub struct TestRun {
    pub passed: bool,
    /// Tail of the output: the failing assertion or traceback, or empty when everything passed.
    pub output: String,
    pub timed_out: bool,
    pub duration_ms: u64,
}

#[derive(Debug, Clone)]
pub struct CodeRunner {
    sandbox: Sandbox,
    python: Option<String>,
    allow_unconfined: bool,
}

const OK_MARK: &str = "TRAIL_OK";

impl CodeRunner {
    pub fn new(sandbox: Sandbox) -> CodeRunner {
        let python = ["python3", "python"].iter().find(|p| {
            std::process::Command::new(p).arg("--version").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
        });
        CodeRunner { sandbox, python: python.map(|s| s.to_string()), allow_unconfined: false }
    }

    /// Development and benchmarking only: run checks even when files cannot be confined.
    pub fn allow_unconfined(mut self, yes: bool) -> Self {
        self.allow_unconfined = yes;
        self
    }

    pub fn sandbox(&self) -> &Sandbox {
        &self.sandbox
    }

    /// Why Python code cannot be executed here, or `None` when it can.
    pub fn python_unavailable(&self) -> Option<String> {
        if self.python.is_none() {
            return Some("Python is not installed on this device".into());
        }
        if !self.sandbox.isolation().confines_files() && !self.allow_unconfined {
            return Some("no sandbox is available on this platform, so code is not executed automatically".into());
        }
        None
    }

    async fn run_python(&self, files: &[(&str, &str)], script: &str, timeout: Duration) -> Result<crate::sandbox::RunOutput> {
        if let Some(why) = self.python_unavailable() {
            return Err(Error::Denied(why));
        }
        let dir = tempfile::Builder::new().prefix("waystone-check-").tempdir()?;
        for (name, content) in files {
            tokio::fs::write(dir.path().join(name), content).await?;
        }
        // -E/-s: ignore PYTHON* variables and user site-packages. -B: write no bytecode.
        let mut spec = RunSpec::new(self.python.as_deref().unwrap_or("python3"), &["-E", "-s", "-B", script], dir.path());
        spec.timeout = timeout;
        spec.memory_mb = Some(1024);
        spec.max_output = 64 << 10;
        self.sandbox.run(spec).await
    }

    /// Run `code` as `solution.py` against `tests` (plain asserts that import `*` from it).
    pub async fn python_tests(&self, code: &str, tests: &str) -> Result<TestRun> {
        let test_file = format!("from solution import *\n{tests}\nprint('{OK_MARK}')\n");
        let out = self.run_python(&[("solution.py", code), ("test_solution.py", &test_file)], "test_solution.py", Duration::from_secs(25)).await?;
        let passed = out.success() && out.stdout.contains(OK_MARK);
        let source = if out.stderr.trim().is_empty() { &out.stdout } else { &out.stderr };
        let tail: Vec<&str> = source.trim().lines().rev().take(12).collect();
        let output = if out.timed_out { "timed out".to_string() } else if passed { String::new() } else { tail.into_iter().rev().collect::<Vec<_>>().join("\n") };
        Ok(TestRun { passed, output, timed_out: out.timed_out, duration_ms: out.duration_ms })
    }

    /// Does the code at least parse and import without raising?
    pub async fn python_loads(&self, code: &str) -> Result<TestRun> {
        self.python_tests(code, "").await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_the_right_block() {
        let reply = "Here you go:\n```python\ndef f():\n    return 1\n```\nand a shell line:\n```bash\npip install x && echo this is a much longer line than the function\n```";
        assert_eq!(extract_code(reply, "python"), "def f():\n    return 1\n");
        assert_eq!(extract_blocks(reply).len(), 2);
        assert_eq!(extract_code("no fences here", "python"), "no fences here");
        let two = "```\nshort\n```\n```\nmuch longer block\n```";
        assert_eq!(extract_code(two, "python"), "much longer block\n");
        assert_eq!(guess_language("Fix this:\n```py\nx=1\n```"), Some("python"));
        assert_eq!(guess_language("Write a Rust function"), Some("rust"));
        assert_eq!(guess_language("hello there"), None);
    }

    #[tokio::test]
    async fn runs_tests_in_the_sandbox() {
        let runner = CodeRunner::new(Sandbox::detect(&[]));
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        let good = "def add(a, b):\n    return a + b\n";
        let run = runner.python_tests(good, "assert add(2, 3) == 5\nassert add(-1, 1) == 0").await.unwrap();
        assert!(run.passed, "{}", run.output);
        let bad = "def add(a, b):\n    return a - b\n";
        let run = runner.python_tests(bad, "assert add(2, 3) == 5, 'two plus three'").await.unwrap();
        assert!(!run.passed);
        assert!(run.output.contains("AssertionError"), "{}", run.output);
        let broken = runner.python_loads("def oops(:\n  pass").await.unwrap();
        assert!(!broken.passed && broken.output.contains("SyntaxError"), "{}", broken.output);
        // Candidate code cannot reach the network or loop forever.
        let net = "import socket\ndef probe():\n    s = socket.socket(); s.settimeout(2)\n    try:\n        s.connect(('1.1.1.1', 53)); return True\n    except OSError:\n        return False\n";
        let run = runner.python_tests(net, "assert probe() is False").await.unwrap();
        assert!(run.passed, "sandboxed code reached the network: {}", run.output);
    }

    #[tokio::test]
    async fn refuses_to_execute_without_a_sandbox() {
        let runner = CodeRunner::new(Sandbox::unisolated());
        if runner.python.is_none() {
            return;
        }
        let err = runner.python_tests("x = 1", "assert x == 1").await.unwrap_err();
        assert!(matches!(err, Error::Denied(_)), "{err}");
        let allowed = CodeRunner::new(Sandbox::unisolated()).allow_unconfined(true);
        assert!(allowed.python_tests("x = 1", "assert x == 1").await.unwrap().passed);
    }
}
