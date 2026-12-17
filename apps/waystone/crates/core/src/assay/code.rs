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

fn language_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(python|pytest|typescript|javascript|node\.js|rust|kotlin|swift|java|c\+\+|c#|golang|ruby|php|sql|bash|dart|flutter|react)(?:\b|\s|$)").unwrap())
}

/// Guess the language a request is about, from its fences and wording.
pub fn guess_language(text: &str) -> Option<&'static str> {
    for b in extract_blocks(text) {
        match b.lang.as_str() {
            "python" | "py" | "python3" => return Some("python"),
            "javascript" | "js" | "node" | "jsx" => return Some("javascript"),
            "typescript" | "ts" | "tsx" => return Some("typescript"),
            "rust" | "rs" => return Some("rust"),
            "java" => return Some("java"),
            "kotlin" | "kt" => return Some("kotlin"),
            "swift" => return Some("swift"),
            "cpp" | "c++" | "cc" => return Some("c++"),
            "csharp" | "cs" | "c#" => return Some("c#"),
            "go" | "golang" => return Some("go"),
            "sql" => return Some("sql"),
            "bash" | "sh" | "shell" => return Some("bash"),
            "html" => return Some("html"),
            "css" => return Some("css"),
            "dart" => return Some("dart"),
            _ => {}
        }
    }
    let low = text.to_lowercase();
    if low.contains("def ") && low.contains("):") {
        return Some("python");
    }
    language_re().captures(&low).map(|c| match &c[1] {
        "python" | "pytest" => "python",
        "typescript" | "react" => "typescript",
        "javascript" | "node.js" => "javascript",
        "rust" => "rust",
        "kotlin" => "kotlin",
        "swift" => "swift",
        "java" => "java",
        "c++" => "c++",
        "c#" => "c#",
        "golang" => "go",
        "ruby" => "ruby",
        "php" => "php",
        "sql" => "sql",
        "bash" => "bash",
        _ => "dart",
    })
}

/// What a request says about the code it wants: names it expects to exist and example calls
/// it quotes. Used as smoke checks when the request carries no tests of its own.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PromptHints {
    /// Identifiers the request writes as `name(...)`.
    pub names: Vec<String>,
    /// Complete calls with literal arguments, e.g. `find([1, 3, 5], 5)`.
    pub calls: Vec<String>,
    /// The same calls, each with what the sentence quoting it says about errors.
    pub quoted: Vec<QuotedCall>,
}

/// A call a request quotes, and what the sentence that quotes it says about errors.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
pub struct QuotedCall {
    pub call: String,
    /// The sentence says nothing of errors, raising, failure or invalid input, so the call is
    /// a valid example and any exception from it is a failure.
    pub valid: bool,
    /// Exceptions the sentence says should or may be raised.
    pub expected: Vec<String>,
}

/// Words that put a call among the ones that may fail on purpose.
fn error_words_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:rais(?:e|es|ed|ing)|throw(?:s|n|ing)?|threw|errors?|exceptions?|invalid|reject(?:s|ed|ing)?|fail(?:s|ed|ing|ures?)?|crash(?:es|ed|ing)?|illegal|not allowed|must not|cannot|can't)\b").unwrap()
    })
}

fn exception_name_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b([A-Z][A-Za-z]*(?:Error|Exception))\b").unwrap())
}

/// "should raise", "may throw", "is expected to raise", or a sentence that starts "Raise": an
/// error the request asks for.
fn expected_error_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(?:\b(?:should|must|may|might|can|has to|have to|needs? to|ought to|is (?:expected|supposed|allowed) to)\s+(?:\w+\s+){0,2}?|^\s*|[.;:]\s+)(?:rais|throw)\w*").unwrap()
    })
}

/// The exception names a verb such as "should raise" governs: the one right after it, and any
/// joined to it by "or", "and", "/" or a comma.
fn governed_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\W{0,3}(?:an?\s+)?`?[A-Z]\w*(?:Error|Exception)`?(?:\s*(?:,|or|and|/)\s*`?[A-Z]\w*(?:Error|Exception)`?)*").unwrap())
}

/// Exceptions a sentence says should or may be raised. "It raises IndexError; it should raise
/// ValueError" asks for ValueError only.
fn expected_errors(sentence: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for m in expected_error_re().find_iter(sentence) {
        if let Some(g) = governed_re().find(&sentence[m.end()..]) {
            for c in exception_name_re().captures_iter(g.as_str()) {
                if !out.iter().any(|n| n == &c[1]) {
                    out.push(c[1].to_string());
                }
            }
        }
    }
    out
}

fn ends_with_abbreviation(s: &str) -> bool {
    let low = s.to_ascii_lowercase();
    ["e.g", "i.e", "etc", "vs", "cf", "approx"].iter().any(|a| low.ends_with(a) && low[..low.len() - a.len()].chars().last().is_none_or(|c| !c.is_ascii_alphanumeric()))
}

/// The clauses of `prose` as byte ranges: split at full stops, question and exclamation marks,
/// semicolons, colons and line breaks, but not inside inline code, in a number such as 0.5, or
/// after an abbreviation such as "e.g.".
pub fn clause_ranges(prose: &str) -> Vec<(usize, usize)> {
    let b = prose.as_bytes();
    let mut out = Vec::new();
    let (mut start, mut code) = (0usize, false);
    for i in 0..b.len() {
        let followed_by_space = i + 1 == b.len() || b[i + 1].is_ascii_whitespace();
        let end = match b[i] {
            b'`' => {
                code = !code;
                false
            }
            b'\n' => {
                code = false;
                true
            }
            b';' => !code,
            b':' => !code && followed_by_space,
            b'.' | b'?' | b'!' => !code && followed_by_space && !ends_with_abbreviation(&prose[start..i]),
            _ => false,
        };
        if end {
            out.push((start, i + 1));
            start = i + 1;
        }
    }
    if start < b.len() {
        out.push((start, b.len()));
    }
    out
}

fn span_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"`([^`\n]{1,200})`").unwrap())
}

fn call_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^([A-Za-z_][A-Za-z0-9_]*)\((.*)\)$").unwrap())
}

fn string_literal_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#""(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'"#).unwrap())
}

/// Are these call arguments nothing but literals?
fn literal_args(args: &str) -> bool {
    let without_strings = string_literal_re().replace_all(args, "0");
    let without_words = without_strings.replace("True", "1").replace("False", "0").replace("None", "0");
    without_words.chars().all(|c| c.is_ascii_digit() || matches!(c, ' ' | ',' | '.' | '[' | ']' | '(' | ')' | '{' | '}' | ':' | '-' | '+'))
}

/// Read names and example calls out of a request. Fenced code in the request is ignored:
/// only what the user wrote about the code in prose counts.
pub fn prompt_hints(prompt: &str) -> PromptHints {
    let prose = fence_re().replace_all(prompt, " ");
    let clauses = clause_ranges(&prose);
    let mut hints = PromptHints::default();
    for cap in span_re().captures_iter(&prose) {
        let at = cap.get(0).map_or(0, |m| m.start());
        let span = cap[1].trim();
        let head = span.split('(').next().unwrap_or("");
        if span.contains('(') && !head.is_empty() && head.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && !head.starts_with(|c: char| c.is_ascii_digit()) {
            if !hints.names.iter().any(|n| n == head) {
                hints.names.push(head.to_string());
            }
        }
        if let Some(call) = call_re().captures(span) {
            if literal_args(&call[2]) && !hints.calls.iter().any(|c| c == span) && hints.calls.len() < 8 {
                // The whole sentence decides, not the clause: "`f(x)` returns 1; `f(y)` raises
                // ValueError" is read as a sentence that talks about errors, for both calls.
                let (s, e) = sentence_around(&prose, &clauses, at);
                let sentence = &prose[s..e];
                let valid = !error_words_re().is_match(sentence) && !exception_name_re().is_match(sentence);
                let expected = expected_errors(sentence);
                hints.calls.push(span.to_string());
                hints.quoted.push(QuotedCall { call: span.to_string(), valid, expected });
            }
        }
    }
    hints
}

/// The sentence (not just the clause) around byte `at`: clauses joined up to the nearest full
/// stop, question mark, exclamation mark or line break.
fn sentence_around(prose: &str, clauses: &[(usize, usize)], at: usize) -> (usize, usize) {
    let Some(i) = clauses.iter().position(|(s, e)| *s <= at && at < *e) else { return (0, prose.len()) };
    let ends_sentence = |(_, e): (usize, usize)| matches!(prose.as_bytes()[e - 1], b'.' | b'?' | b'!' | b'\n');
    let mut first = i;
    while first > 0 && !ends_sentence(clauses[first - 1]) {
        first -= 1;
    }
    let mut last = i;
    while last + 1 < clauses.len() && !ends_sentence(clauses[last]) {
        last += 1;
    }
    (clauses[first].0, clauses[last].1)
}

/// The code a request quotes: its longest Python (or untagged) fenced block. In a bug report
/// that is the code to fix.
pub fn request_code(request: &str) -> Option<String> {
    extract_blocks(request)
        .into_iter()
        .filter(|b| matches!(b.lang.as_str(), "" | "python" | "py" | "python3"))
        .max_by_key(|b| b.code.chars().count())
        .map(|b| b.code)
        .filter(|c| !c.trim().is_empty())
}

/// The smoke test, which reads its calls from `smoke.json`. Structural failures (a missing
/// name, a crash on a quoted call, a hang) always fail it. Other errors, such as ValueError,
/// fail it only where the request presents the call as a valid example, or where a bug report
/// quotes a call on which the original code failed and the new code still fails the same way.
const SMOKE: &str = r#"import builtins as _b, json as _json, re as _re, signal as _signal
_spec = _json.load(open("smoke.json", encoding="utf-8"))
_src = open("solution.py", encoding="utf-8").read()
for _name in _spec["names"]:
    if hasattr(_b, _name):
        continue
    _defined = _re.search(r"\b(def|class)\s+" + _re.escape(_name) + r"\b", _src) or _re.search(r"(?m)^" + _re.escape(_name) + r"\s*=", _src)
    assert _defined, "the code does not define " + _name

class _Hang(BaseException):
    pass

def _alarm(*_):
    raise _Hang()
_signal.signal(_signal.SIGALRM, _alarm)
_STRUCTURAL = (NameError, TypeError, AttributeError, RecursionError, SyntaxError, ImportError, UnboundLocalError)
# Errors that mean a call broke, rather than that it turned its input down on purpose.
_BROKE = {"IndexError", "KeyError", "ZeroDivisionError", "StopIteration", "OverflowError", "RuntimeError", "AssertionError"}

# A bug report's original code, run on the quoted calls first: what did it do?
_before = {}
if _spec.get("original"):
    _orig = {"__name__": "original"}
    _signal.alarm(5)
    try:
        exec(compile(open("original.py", encoding="utf-8").read(), "original.py", "exec"), _orig)
    except BaseException:
        _orig = None
    finally:
        _signal.alarm(0)
    for _c in _spec["calls"] if _orig is not None else []:
        _signal.alarm(2)
        try:
            eval(_c["call"], _orig)
            _before[_c["call"]] = ""
        except _Hang:
            _before[_c["call"]] = "hang"
        except BaseException as _e:
            _before[_c["call"]] = type(_e).__name__
        finally:
            _signal.alarm(0)

for _c in _spec["calls"]:
    _call = _c["call"]
    # Only calls to a function the code defines at the top level: `keys()` may be a method.
    if not _re.search(r"(?m)^(?:async\s+)?def\s+" + _re.escape(_call.split("(")[0]) + r"\b", _src):
        continue
    _signal.alarm(5)
    try:
        eval(_call)
    except _Hang:
        raise AssertionError(_call + " did not finish within 5 seconds") from None
    except _STRUCTURAL as _e:
        raise AssertionError(_call + " failed: " + type(_e).__name__ + ": " + str(_e)) from None
    except Exception as _e:
        _n = type(_e).__name__
        if _n not in _c["expected"]:
            if _c["valid"]:
                raise AssertionError(_call + " raised " + _n + ": " + str(_e) + ", but the request gives this call as a valid example") from None
            if _before.get(_call) == _n and _n in _BROKE:
                raise AssertionError(_call + " still raises " + _n + ": " + str(_e) + ", the failure the request reports") from None
    finally:
        _signal.alarm(0)
"#;

/// Tests and examples a request carries about the code it wants: what the user themselves
/// said must hold. Running them is the one check on code that is exact.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
pub struct TestMaterial {
    /// Fenced blocks from the request that contain asserts, doctest examples or test functions.
    pub blocks: Vec<String>,
    /// Inline code that is itself a test: `assert f(1) == 2` or `f(1) == 2`.
    pub spans: Vec<String>,
    /// (call, expected value) pairs stated in prose: "`f(2)` should return `4`".
    pub expectations: Vec<(String, String)>,
}

impl TestMaterial {
    pub fn is_empty(&self) -> bool {
        self.blocks.is_empty() && self.spans.is_empty() && self.expectations.is_empty()
    }
}

fn test_block_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^\s*(assert\s|>>> |def test_\w*\(|class \w+\((unittest\.)?TestCase\))").unwrap())
}

fn expectation_re(lenient: bool) -> &'static Regex {
    static STRICT: OnceLock<Regex> = OnceLock::new();
    static LENIENT: OnceLock<Regex> = OnceLock::new();
    // A call in backticks, wording that states what it must evaluate to, a value in backticks.
    let build = |verbs: &str| Regex::new(&format!(r"`([A-Za-z_][A-Za-z0-9_.]*\([^`\n]*\))`\s*(?:{verbs})\s*`([^`\n]+)`")).unwrap();
    const STRICT_VERBS: &str = r"(?:should|must|has to|needs to|is expected to|is supposed to)\s+(?:return|give|be|equal|produce|yield|evaluate to|output)|→|->|=>|==";
    if lenient {
        LENIENT.get_or_init(|| build(&format!(r"{STRICT_VERBS}|returns|gives|yields|is|evaluates to|produces")))
    } else {
        STRICT.get_or_init(|| build(STRICT_VERBS))
    }
}

fn inline_test_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^(?:assert\s+.+|[A-Za-z_][A-Za-z0-9_.]*\(.*\)\s*==\s*.+)$").unwrap())
}

/// A line of the request, outside code fences, that is itself an assert statement calling
/// something: tests pasted as plain text ("Tests:\nassert f(2) == 4").
fn bare_assert_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^[ \t]*(assert[ \t]+[^\n`]*\([^\n`]*?)[ \t;]*$").unwrap())
}

fn defined_function_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^[ \t]*(?:async[ \t]+)?def[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*\(").unwrap())
}

/// A docstring line giving an example in one of the forms people write besides doctest:
/// `f(2) == 4`, `f(2) ➞ 4`, `f(2) => 4`, `f(2) -> 4`, `f(2) ==> 4`, `f(2) → 4`.
fn docstring_example_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[ \t]*([A-Za-z_][A-Za-z0-9_]*)(\(.*\))[ \t]*(?:==>|==|➞|=>|->|→)[ \t]*(.+?)[ \t]*$").unwrap())
}

/// The expected value of a docstring example, cleaned of what is not Python: an explanation
/// before the result ("1 + 9 + 0 = 10" keeps "10"), a comment, a closing full stop, and
/// lower-case `true`, `false` and `null`. A value the runner still cannot evaluate is skipped
/// there, never counted.
fn example_value(raw: &str) -> Option<String> {
    let mut v = raw.trim();
    if let Some(i) = v.find(" #") {
        v = v[..i].trim();
    }
    if !v.contains('"') && !v.contains('\'') {
        // The last `=` that is not part of `==`, `<=`, `>=` or `!=` starts the result.
        let b = v.as_bytes();
        let last = (0..b.len()).rev().find(|&i| b[i] == b'=' && (i == 0 || !b"=<>!".contains(&b[i - 1])) && b.get(i + 1) != Some(&b'='));
        if let Some(i) = last {
            v = v[i + 1..].trim();
        }
    }
    v = v.trim_end_matches([',', ';']);
    if v.ends_with('.') && !v[..v.len() - 1].ends_with(|c: char| c.is_ascii_digit()) {
        v = &v[..v.len() - 1];
    }
    let v = match v.to_ascii_lowercase().as_str() {
        "true" => "True",
        "false" => "False",
        "null" | "none" => "None",
        _ => v,
    };
    (!v.is_empty()).then(|| v.to_string())
}

/// Examples in a code stub's docstring, as (call, expected value) pairs. Only calls to a
/// function the block itself defines count, so an arrow in other text is not read as a test;
/// doctest lines (`>>>`) are left to the doctest runner.
fn docstring_examples(code: &str) -> Vec<(String, String)> {
    let names: Vec<&str> = defined_function_re().captures_iter(code).map(|c| c.get(1).unwrap().as_str()).collect();
    if names.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for line in code.lines() {
        // An example can share its line with the docstring's opening quotes.
        let line = line.trim_start().trim_start_matches("\"\"\"").trim_start_matches("'''");
        if line.starts_with(">>>") {
            continue;
        }
        if let Some(c) = docstring_example_re().captures(line) {
            if !names.contains(&&c[1]) {
                continue;
            }
            if let Some(want) = example_value(&c[3]) {
                out.push((format!("{}{}", &c[1], c[2].trim_end()), want));
            }
        }
    }
    out
}

/// Collect the tests a request carries. `lenient` also reads plain statements of behaviour
/// ("`f(2)` returns `4`") as expectations. That is right when new code is being asked for; in
/// a bug report the same words usually describe what goes wrong, so there only wording that
/// states what should happen counts.
pub fn test_material(prompt: &str, lenient: bool) -> TestMaterial {
    let mut m = TestMaterial::default();
    for b in extract_blocks(prompt) {
        let python = matches!(b.lang.as_str(), "" | "python" | "py" | "python3" | "pycon" | "doctest" | "pytest");
        if python && lenient {
            // A stub for new code whose docstring states examples: the user's own tests. In a
            // bug report the quoted code is the buggy one, so its docstring is left alone.
            for pair in docstring_examples(&b.code) {
                if m.expectations.len() < 16 && !m.expectations.contains(&pair) {
                    m.expectations.push(pair);
                }
            }
        }
        if python && test_block_re().is_match(&b.code) && m.blocks.len() < 6 && b.code.len() <= 20_000 {
            m.blocks.push(b.code);
        }
    }
    let prose = fence_re().replace_all(prompt, " ");
    for cap in expectation_re(lenient).captures_iter(&prose) {
        let pair = (cap[1].trim().to_string(), cap[2].trim().to_string());
        if m.expectations.len() < 16 && !m.expectations.contains(&pair) {
            m.expectations.push(pair);
        }
    }
    for cap in span_re().captures_iter(&prose) {
        let span = cap[1].trim();
        if inline_test_re().is_match(span) && m.spans.len() < 16 && !m.spans.iter().any(|x| x == span) {
            m.spans.push(span.to_string());
        }
    }
    // Asserts pasted as plain lines. A line that only reads like one ("assert that it works")
    // is left out; one that is not valid Python is skipped by the runner, never counted.
    for cap in bare_assert_re().captures_iter(&prose) {
        let line = cap[1].trim();
        if !line.starts_with("assert that ") && inline_test_re().is_match(line) && m.spans.len() < 16 && !m.spans.iter().any(|x| x == line) {
            m.spans.push(line.to_string());
        }
    }
    m
}

/// The Python that runs a request's own tests against `solution.py`. It prints one line,
/// `TESTS_MARK` followed by JSON: how many tests ran and what failed. A test that cannot be
/// run for reasons that are not the solution's fault (it needs a fixture, a file, a name the
/// request never defined) is left out rather than counted as a failure.
fn user_tests_script() -> String {
    format!(
        r#"import ast as _ast, doctest as _doctest, json as _json, signal as _signal, sys as _sys, traceback as _tb, types as _types
import solution as _sol
_material = _json.load(open("material.json", encoding="utf-8"))
_base = {{k: v for k, v in vars(_sol).items() if not k.startswith("__")}}
_ran, _failed = 0, []

def _alarm(*_):
    raise TimeoutError("did not finish within 5 seconds")
_signal.signal(_signal.SIGALRM, _alarm)

def _from_solution(exc):
    # Did the error come out of the code under test?
    frames = _tb.extract_tb(exc.__traceback__)
    return any(f.filename.endswith("solution.py") for f in frames)

def _calls_solution(node):
    for n in _ast.walk(node):
        if isinstance(n, _ast.Call):
            f = n.func
            name = f.id if isinstance(f, _ast.Name) else (f.attr if isinstance(f, _ast.Attribute) else None)
            if name in _base and callable(_base[name]):
                return True
    return False

def _short(v):
    r = repr(v)
    return r if len(r) <= 160 else r[:157] + "..."

def _run(label, fn):
    # fn returns None when the test passes, or a message when it fails.
    global _ran
    _signal.alarm(5)
    try:
        msg = fn()
    except AssertionError as e:
        msg = label + " failed" + (": " + str(e) if str(e) else "")
    except TimeoutError as e:
        msg = label + " " + str(e)
    except Exception as e:
        if not _from_solution(e):
            return
        msg = label + " raised " + type(e).__name__ + ": " + str(e)
    finally:
        _signal.alarm(0)
    _ran += 1
    if msg:
        _failed.append(msg[:400])

def _same(got, want, loose):
    if got == want:
        return True
    if not loose:
        return False
    # Examples written in prose or a docstring are informal about containers: `[1, 2]` for a
    # tuple, `("Venus")` for a one-item tuple. A real assert keeps Python's own equality.
    seq = (list, tuple)
    if isinstance(got, seq) and isinstance(want, seq):
        return list(got) == list(want)
    if isinstance(got, seq) and len(got) == 1 and not isinstance(want, seq):
        return got[0] == want
    return False

def _compare(src_left, src_right, ns, label=None, loose=False):
    def go():
        got = eval(src_left, ns)
        want = eval(src_right, ns)
        return None if _same(got, want, loose) else src_left + " returned " + _short(got) + ", expected " + _short(want)
    _run(label or src_left, go)

def _assert_node(node, src, ns):
    test = node.test
    if isinstance(test, _ast.Compare) and len(test.ops) == 1 and isinstance(test.ops[0], _ast.Eq):
        left, right = _ast.get_source_segment(src, test.left), _ast.get_source_segment(src, test.comparators[0])
        if left and right:
            return _compare(left, right, ns)
    code = compile(_ast.Module(body=[node], type_ignores=[]), "<test>", "exec")
    _run((_ast.get_source_segment(src, node) or "assert").strip().splitlines()[0][:200], lambda: exec(code, ns))

def _bind_imports(node, ns):
    # Tests often import the code under another module name; point that name at the solution.
    for alias in node.names:
        if isinstance(node, _ast.Import):
            try:
                ns[(alias.asname or alias.name).split(".")[0]] = __import__(alias.name)
            except Exception:
                ns[alias.asname or alias.name.split(".")[0]] = _sol
        else:
            try:
                mod = __import__(node.module or "", fromlist=[alias.name])
                ns[alias.asname or alias.name] = getattr(mod, alias.name)
            except Exception:
                if alias.name in _base:
                    ns[alias.asname or alias.name] = _base[alias.name]

def _block(src):
    ns = dict(_base)
    examples = []
    if ">>> " in src:
        try:
            examples = _doctest.DocTestParser().get_examples(src)
        except Exception:
            examples = []
    if examples:
        for ex in examples:
            source, want = ex.source.strip(), ex.want.strip()
            # Parsed from the whole stub, the last example of a docstring takes the closing
            # quotes as part of its output; they are the docstring's, not the example's.
            for _q in ('\"\"\"', "'''"):
                if want.endswith(_q):
                    want = want[: -len(_q)].rstrip()
            try:
                tree = _ast.parse(source)
            except SyntaxError:
                return
            if not want or want.startswith("Traceback"):
                try:
                    exec(compile(tree, "<example>", "exec"), ns)
                except Exception:
                    if want.startswith("Traceback"):
                        continue
                    return
                continue
            if len(tree.body) != 1 or not isinstance(tree.body[0], _ast.Expr) or not _calls_solution(tree):
                continue
            def go(source=source, want=want):
                got = eval(source, ns)
                if repr(got) == want or str(got) == want:
                    return None
                try:
                    if got == _ast.literal_eval(want):
                        return None
                except Exception:
                    pass
                return source + " returned " + _short(got) + ", expected " + want[:160]
            _run(source, go)
        return
    try:
        tree = _ast.parse(src)
    except SyntaxError:
        return
    for node in tree.body:
        if isinstance(node, (_ast.Import, _ast.ImportFrom)):
            _bind_imports(node, ns)
        elif isinstance(node, _ast.Assert) and _calls_solution(node):
            _assert_node(node, src, ns)
        elif isinstance(node, _ast.FunctionDef) and node.name.startswith("test") and not node.args.args and _calls_solution(node):
            code = compile(_ast.Module(body=[node], type_ignores=[]), "<test>", "exec")
            scope = dict(ns)
            try:
                exec(code, scope)
            except Exception:
                continue
            _run(node.name + "()", lambda f=scope[node.name]: f())
        elif isinstance(node, _ast.ClassDef) and _calls_solution(node) and any("TestCase" in _ast.unparse(b) for b in node.bases):
            import unittest
            scope = dict(ns)
            scope.setdefault("unittest", unittest)
            scope.setdefault("TestCase", unittest.TestCase)
            try:
                exec(compile(_ast.Module(body=[node], type_ignores=[]), "<test>", "exec"), scope)
                cls = scope[node.name]
                names = unittest.defaultTestLoader.getTestCaseNames(cls)
            except Exception:
                continue
            for name in names:
                def go(name=name, cls=cls):
                    case = cls(name)
                    try:
                        case.setUp()
                        getattr(case, name)()
                    finally:
                        try:
                            case.tearDown()
                        except Exception:
                            pass
                    return None
                _run(node.name + "." + name, go)

for _src in _material.get("blocks", []):
    try:
        _block(_src)
    except Exception:
        pass
for _call, _want in _material.get("expectations", []):
    try:
        _tree = _ast.parse(_call, mode="eval")
        _ast.parse(_want, mode="eval")
    except SyntaxError:
        continue
    if not _calls_solution(_tree):
        continue
    try:
        eval(_want, dict(_base))
    except Exception:
        continue
    _compare(_call, _want, dict(_base), loose=True)
for _span in _material.get("spans", []):
    _text = _span if _span.startswith("assert") else "assert " + _span
    try:
        _tree = _ast.parse(_text)
    except SyntaxError:
        continue
    _node = _tree.body[0]
    if len(_tree.body) == 1 and isinstance(_node, _ast.Assert) and _calls_solution(_node):
        _ns = dict(_base)
        try:
            # Both sides must be computable: `f(n) == f(n - 1) + 1` is a property, not a test.
            for _name in {{n.id for n in _ast.walk(_node) if isinstance(n, _ast.Name)}}:
                if _name not in _ns and not hasattr(__builtins__, _name):
                    raise NameError(_name)
        except NameError:
            continue
        _assert_node(_node, _text, _ns)

print("{mark}" + _json.dumps({{"ran": _ran, "failed": _failed[:8], "failures": len(_failed)}}))
"#,
        mark = TESTS_MARK
    )
}

/// Outcome of running a request's own tests.
#[derive(Debug, Clone, PartialEq)]
pub struct UserTestRun {
    /// Tests that could be run.
    pub ran: u32,
    /// How many of them failed.
    pub failures: u32,
    /// What failed, most useful first (at most eight).
    pub failed: Vec<String>,
    pub timed_out: bool,
}

#[derive(Debug, Clone)]
pub struct ProgramRun {
    /// Finished without an error.
    pub ok: bool,
    pub stdout: String,
    /// The end of the error output, when it failed.
    pub error: String,
    pub timed_out: bool,
}

#[derive(Debug, Clone)]
pub struct TestRun {
    pub passed: bool,
    /// Tail of the output: the failing assertion or traceback, or empty when everything passed.
    pub output: String,
    pub timed_out: bool,
    pub duration_ms: u64,
}

/// What probes may be compared with: the request, to tell which tests restate its own
/// examples, and for a bug report the original code it quotes.
#[derive(Debug, Clone, Copy, Default)]
pub struct ProbeContext<'a> {
    pub request: &'a str,
    pub original: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct CodeRunner {
    sandbox: Sandbox,
    python: Option<String>,
    node: Option<String>,
    allow_unconfined: bool,
}

const OK_MARK: &str = "TRAIL_OK";
const TESTS_MARK: &str = "WAYSTONE_TESTS ";
const PROBES_MARK: &str = "WAYSTONE_PROBES ";

impl CodeRunner {
    pub fn new(sandbox: Sandbox) -> CodeRunner {
        let python = ["python3", "python"].iter().find(|p| {
            std::process::Command::new(p).arg("--version").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
        });
        let node = ["node"].iter().find(|p| {
            std::process::Command::new(p).arg("--version").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
        });
        CodeRunner { sandbox, python: python.map(|s| s.to_string()), node: node.map(|s| s.to_string()), allow_unconfined: false }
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
        self.python_tests_with(code, tests, &[]).await
    }

    /// [`Self::python_tests`] with data files placed next to the code.
    async fn python_tests_with(&self, code: &str, tests: &str, data: &[(&str, &str)]) -> Result<TestRun> {
        let test_file = format!("from solution import *\n{tests}\nprint('{OK_MARK}')\n");
        let mut files: Vec<(&str, &str)> = vec![("solution.py", code), ("test_solution.py", &test_file)];
        files.extend_from_slice(data);
        let out = self.run_python(&files, "test_solution.py", Duration::from_secs(25)).await?;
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

    /// Load the code and run the smoke checks a request implies (see [`prompt_hints`]). For a
    /// bug report, `original` is the code it quotes: a quoted call on which the original broke
    /// must not break the same way in the new code.
    pub async fn python_check(&self, code: &str, hints: &PromptHints, original: Option<&str>) -> Result<TestRun> {
        // The calls travel as a data file, never as source text.
        let spec = serde_json::json!({"names": hints.names, "calls": hints.quoted, "original": original.is_some()});
        let spec = serde_json::to_string(&spec)?;
        let mut data: Vec<(&str, &str)> = vec![("smoke.json", &spec)];
        if let Some(orig) = original {
            data.push(("original.py", orig));
        }
        self.python_tests_with(code, SMOKE, &data).await
    }

    /// Run the tests a request carries (see [`test_material`]) against `code`. `None` when
    /// none of them could be run, so there is nothing to report.
    pub async fn python_user_tests(&self, code: &str, material: &TestMaterial) -> Result<Option<UserTestRun>> {
        if material.is_empty() {
            return Ok(None);
        }
        // The material travels as a data file, never as source text.
        let payload = serde_json::to_string(material)?;
        let script = user_tests_script();
        let out = self.run_python(&[("solution.py", code), ("material.json", &payload), ("user_tests.py", &script)], "user_tests.py", Duration::from_secs(40)).await?;
        if out.timed_out {
            return Ok(Some(UserTestRun { ran: 1, failures: 1, failed: vec!["the tests did not finish in time".into()], timed_out: true }));
        }
        let Some(line) = out.stdout.lines().rev().find_map(|l| l.strip_prefix(TESTS_MARK)) else {
            // The solution did not even import; the smoke check reports that.
            return Ok(None);
        };
        let v: serde_json::Value = serde_json::from_str(line).map_err(Error::other)?;
        let ran = v["ran"].as_u64().unwrap_or(0) as u32;
        if ran == 0 {
            return Ok(None);
        }
        let failed: Vec<String> = v["failed"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
        Ok(Some(UserTestRun { ran, failures: v["failures"].as_u64().unwrap_or(failed.len() as u64) as u32, failed, timed_out: false }))
    }

    /// Run probe statements (see [`super::probe`]) against `code`, one unit at a time. With the
    /// request in `context`, tests that restate its own examples are marked as grounded.
    pub async fn python_probes(&self, code: &str, probes: &str, context: ProbeContext<'_>) -> Result<super::probe::ProbeRun> {
        let script = super::probe::harness(PROBES_MARK);
        let mut files: Vec<(&str, &str)> = vec![("solution.py", code), ("probes.py", probes), ("probe_runner.py", &script)];
        if !context.request.trim().is_empty() {
            files.push(("request.txt", context.request));
            if let Some(orig) = context.original {
                files.push(("original.py", orig));
            }
        }
        let out = self.run_python(&files, "probe_runner.py", Duration::from_secs(60)).await?;
        if out.timed_out {
            return Ok(super::probe::ProbeRun { load: Some("the tests did not finish within 60 seconds".into()), results: Vec::new() });
        }
        let Some(line) = out.stdout.lines().rev().find_map(|l| l.strip_prefix(PROBES_MARK)) else {
            let tail: Vec<&str> = out.stderr.trim().lines().rev().take(6).collect();
            let why = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
            return Ok(super::probe::ProbeRun { load: Some(if why.is_empty() { "the program stopped the test run".into() } else { why }), results: Vec::new() });
        };
        serde_json::from_str(line).map_err(Error::other)
    }

    /// Run a program that works a problem out (see [`super::program`]) and return its output.
    pub async fn python_program(&self, code: &str) -> Result<ProgramRun> {
        let out = self.run_python(&[("program.py", code), ("run_program.py", super::program::RUNNER)], "run_program.py", Duration::from_secs(15)).await?;
        let tail: Vec<&str> = out.stderr.trim().lines().rev().take(4).collect();
        Ok(ProgramRun { ok: out.success() && !out.timed_out, stdout: out.stdout, error: tail.into_iter().rev().collect::<Vec<_>>().join("\n"), timed_out: out.timed_out })
    }

    /// Can JavaScript be syntax-checked here?
    pub fn can_check_javascript(&self) -> bool {
        self.node.is_some() && (self.sandbox.isolation().confines_files() || self.allow_unconfined)
    }

    /// Parse JavaScript without running it.
    pub async fn javascript_syntax(&self, code: &str) -> Result<TestRun> {
        let Some(node) = self.node.as_deref().filter(|_| self.can_check_javascript()) else {
            return Err(Error::Denied("JavaScript cannot be checked on this device".into()));
        };
        let dir = tempfile::Builder::new().prefix("waystone-check-").tempdir()?;
        tokio::fs::write(dir.path().join("solution.mjs"), code).await?;
        let mut spec = RunSpec::new(node, &["--check", "solution.mjs"], dir.path());
        spec.timeout = Duration::from_secs(15);
        spec.memory_mb = None;
        spec.max_output = 16 << 10;
        let out = self.sandbox.run(spec).await?;
        let tail: Vec<&str> = out.stderr.trim().lines().take(8).collect();
        Ok(TestRun { passed: out.success(), output: if out.success() { String::new() } else { tail.join("\n") }, timed_out: out.timed_out, duration_ms: out.duration_ms })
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

    #[test]
    fn hints_come_from_prose_only() {
        let prompt = "`find(a, x)` should return the index of `x`. It hangs on `find([1, 3, 5, 7], 7)`. Use `len(a)`; raise `ValueError` when empty.\n```python\ndef helper(q):\n    return `nope(1)`\n```";
        let h = prompt_hints(prompt);
        assert_eq!(h.names, ["find", "len"]);
        assert_eq!(h.calls, ["find([1, 3, 5, 7], 7)"]);
        assert!(literal_args("'a, b', [1, 2], {\"k\": None}, -3.5, True"));
        assert!(!literal_args("x, 1") && !literal_args("__import__('os')"));
        assert_eq!(prompt_hints("Write `wrap_text(text: str, width: int) -> list[str]` please").names, ["wrap_text"]);
    }

    #[test]
    fn clauses_and_what_a_sentence_says_about_errors() {
        let prose = "Write `f(x)`, e.g. `f(0.5)` is `1.0`. Then: a list; done\nnext line";
        let parts: Vec<&str> = clause_ranges(prose).iter().map(|(s, e)| prose[*s..*e].trim()).collect();
        assert_eq!(parts, ["Write `f(x)`, e.g. `f(0.5)` is `1.0`.", "Then:", "a list;", "done", "next line"]);
        let h = prompt_hints("`parse(\"5m\")` returns 300. `parse(\"x\")` should raise `ValueError`. It hangs on `parse(\"\")`; fix it.");
        let summary: Vec<(&str, bool, Vec<String>)> = h.quoted.iter().map(|q| (q.call.as_str(), q.valid, q.expected.clone())).collect();
        assert_eq!(
            summary,
            [("parse(\"5m\")", true, vec![]), ("parse(\"x\")", false, vec!["ValueError".to_string()]), ("parse(\"\")", true, vec![])]
        );
        assert_eq!(expected_errors("`f([])` raises IndexError; it should raise `ValueError` instead."), ["ValueError"]);
        assert_eq!(expected_errors("Raise ValueError or TypeError when the input is bad."), ["ValueError", "TypeError"]);
        assert!(expected_errors("It raises KeyError for a missing key.").is_empty());
        assert_eq!(request_code("Fix this:\n```python\ndef f():\n    return 1\n```\n```bash\nrun it with a much longer shell line here\n```").as_deref(), Some("def f():\n    return 1\n"));
        assert_eq!(request_code("no code here"), None);
    }

    #[tokio::test]
    async fn quoted_valid_calls_must_not_raise_and_reported_failures_must_not_recur() {
        let runner = CodeRunner::new(Sandbox::detect(&[]));
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        // A valid example that raises ValueError fails; the error case may raise it.
        let hints = prompt_hints("Write `duration(text)`. For example `duration(\"45m\")` is 2700. `duration(\"x\")` must raise `ValueError`.");
        let narrow = "def duration(text):\n    if not text.endswith('h'):\n        raise ValueError(text)\n    return int(text[:-1]) * 3600\n";
        let run = runner.python_check(narrow, &hints, None).await.unwrap();
        assert!(!run.passed && run.output.contains("valid example"), "{}", run.output);
        let right = "def duration(text):\n    units = {'h': 3600, 'm': 60}\n    if not text or text[-1] not in units or not text[:-1].isdigit():\n        raise ValueError(text)\n    return int(text[:-1]) * units[text[-1]]\n";
        assert!(runner.python_check(right, &hints, None).await.unwrap().passed);
        // A bug report: the quoted call broke the original with IndexError. A fix that still
        // breaks that way fails; one that raises the error the report asks for passes.
        let report = "`last_item([])` raises IndexError on an empty list; it should raise `ValueError` instead.\n```python\ndef last_item(items):\n    return items[-1]\n```";
        let hints = prompt_hints(report);
        let original = request_code(report);
        let same = "def last_item(items):\n    return items[len(items) - 1]\n";
        let run = runner.python_check(same, &hints, original.as_deref()).await.unwrap();
        assert!(!run.passed && run.output.contains("still raises IndexError"), "{}", run.output);
        let fixed = "def last_item(items):\n    if not items:\n        raise ValueError('empty')\n    return items[-1]\n";
        assert!(runner.python_check(fixed, &hints, original.as_deref()).await.unwrap().passed);
        // Code that swallows ordinary exceptions still cannot hide a hang.
        let hides = "def last_item(items):\n    while True:\n        try:\n            pass\n        except Exception:\n            pass\n";
        let run = runner.python_check(hides, &hints, original.as_deref()).await.unwrap();
        assert!(!run.passed && run.output.contains("did not finish"), "{}", run.output);
    }

    #[tokio::test]
    async fn programs_print_a_closing_expression() {
        let runner = CodeRunner::new(Sandbox::detect(&[]));
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        // Seen from the 0.8B: the answer is computed and left as a bare expression.
        let run = runner.python_program("sum(range(37, 163))\n").await.unwrap();
        assert!(run.ok, "{}", run.error);
        assert_eq!(run.stdout.trim(), "12537");
        // A main() that prints and returns None prints once.
        let run = runner.python_program("def main():\n    print(7 * 6)\n\nmain()\n").await.unwrap();
        assert_eq!(run.stdout.trim(), "42");
        let run = runner.python_program("x = 3\nif __name__ == '__main__':\n    print(x + 1)\n").await.unwrap();
        assert_eq!(run.stdout.trim(), "4");
        let broken = runner.python_program("print(1 +)\n").await.unwrap();
        assert!(!broken.ok && broken.error.contains("SyntaxError"), "{}", broken.error);
    }

    #[tokio::test]
    async fn smoke_checks_catch_structural_failures() {
        let runner = CodeRunner::new(Sandbox::detect(&[]));
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        let hints = prompt_hints("`find(a, x)` returns the index of `x` or -1. It hangs on `find([1, 3, 5, 7], 7)`. `find([], 1)` may raise `ValueError`.");
        let good = "def find(a, x):\n    if not a:\n        raise ValueError('empty')\n    return a.index(x) if x in a else -1\n";
        assert!(runner.python_check(good, &hints, None).await.unwrap().passed);
        let renamed = "def search(a, x):\n    return -1\n";
        let run = runner.python_check(renamed, &hints, None).await.unwrap();
        assert!(!run.passed && run.output.contains("does not define find"), "{}", run.output);
        let hangs = "def find(a, x):\n    while True:\n        pass\n";
        let run = runner.python_check(hangs, &hints, None).await.unwrap();
        assert!(!run.passed && run.output.contains("did not finish"), "{}", run.output);
        let crashes = "def find(a):\n    return 0\n";
        let run = runner.python_check(crashes, &hints, None).await.unwrap();
        assert!(!run.passed && run.output.contains("TypeError"), "{}", run.output);
        if runner.can_check_javascript() {
            assert!(runner.javascript_syntax("export const f = (a) => a.map((x) => x * 2);").await.unwrap().passed);
            assert!(!runner.javascript_syntax("const f = (a => ;").await.unwrap().passed);
        }
    }

    #[test]
    fn finds_the_tests_a_request_carries() {
        let prompt = "Write `slugify(title)`. `slugify(\"Hello World\")` should return `\"hello-world\"` and `slugify(\"\")` -> `\"\"`.\nIt must also satisfy `slugify(\"A  B\") == \"a-b\"`.\n```python\nassert slugify(\"x\") == \"x\"\n```\n```bash\npip install nothing\n```";
        let m = test_material(prompt, false);
        assert_eq!(m.blocks.len(), 1);
        assert_eq!(m.expectations, [("slugify(\"Hello World\")".to_string(), "\"hello-world\"".to_string()), ("slugify(\"\")".to_string(), "\"\"".to_string())]);
        assert_eq!(m.spans, ["slugify(\"A  B\") == \"a-b\""]);
        // A bug report says what goes wrong in the same words a specification uses for what is right.
        let report = "`fib(0)` returns `1`, which is wrong. `fib(0)` should be `0`.";
        assert_eq!(test_material(report, false).expectations, [("fib(0)".to_string(), "0".to_string())]);
        assert_eq!(test_material(report, true).expectations.len(), 2);
        assert!(test_material("Explain what `len(x)` does. No tests here.", true).is_empty());
        assert!(test_material("```python\ndef f(x):\n    return x\n```", true).is_empty());
        // Tests pasted as plain lines, without a fence.
        let plain = "Write a Python function is_prime(n).\nTests:\nassert is_prime(7)\nassert not is_prime(9);\n\n  assert is_prime(2) == True\nassert that it rejects 1 (not prime).\nPlease assert nothing (this is prose).\n```python\nassert is_prime(3)\n```";
        let m = test_material(plain, true);
        assert_eq!(m.spans, ["assert is_prime(7)", "assert not is_prime(9)", "assert is_prime(2) == True"]);
        assert_eq!(m.blocks, ["assert is_prime(3)\n"]);
    }

    #[tokio::test]
    async fn runs_the_tests_a_request_carries() {
        let runner = CodeRunner::new(Sandbox::detect(&[]));
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        let prompt = "`add(2, 3)` should return `5`. Also `add(-1, 1) == 0`.\n```python\nfrom calc import add\n\ndef add(a, b):\n    return a - b  # the reported bug\n\nassert add(10, 5) == 15\n\ndef test_zero():\n    assert add(0, 0) == 0\n\ndef test_needs_fixture(tmp_path):\n    assert add(1, 1) == 3\n```\n```\n>>> add(1, 2)\n3\n>>> add('a', 'b')\n'ab'\n```";
        let material = test_material(prompt, false);
        let good = "def add(a, b):\n    return a + b\n";
        let run = runner.python_user_tests(good, &material).await.unwrap().expect("tests ran");
        assert_eq!((run.ran, run.failures), (6, 0), "{run:?}");
        // The block's own copy of the buggy function must not replace the code under test,
        // and the test that needs a fixture is left out rather than counted.
        let bad = "def add(a, b):\n    return a - b\n";
        let run = runner.python_user_tests(bad, &material).await.unwrap().expect("tests ran");
        assert_eq!(run.ran, 6);
        assert_eq!(run.failures, 5, "{run:?}");
        assert!(run.failed.iter().any(|f| f.contains("add(2, 3) returned -1, expected 5")), "{run:?}");
        assert!(run.failed.iter().any(|f| f.contains("TypeError")), "{run:?}");
        // Code that hangs fails its test instead of hanging the check.
        let hangs = "def add(a, b):\n    while True:\n        pass\n";
        let run = runner.python_user_tests(hangs, &test_material("`add(1, 1)` should be `2`.", false)).await.unwrap().expect("tests ran");
        assert_eq!((run.ran, run.failures), (1, 1));
        assert!(run.failed[0].contains("did not finish"), "{run:?}");
        // Nothing runnable: nothing to report.
        assert!(runner.python_user_tests(good, &test_material("`other(1)` should be `2`.", false)).await.unwrap().is_none());
        // unittest classes work too.
        let cls = "```python\nimport unittest\nclass T(unittest.TestCase):\n    def test_sum(self):\n        self.assertEqual(add(2, 2), 4)\n    def test_neg(self):\n        self.assertEqual(add(-2, 2), 0)\n```";
        let run = runner.python_user_tests(bad, &test_material(cls, false)).await.unwrap().expect("tests ran");
        assert_eq!((run.ran, run.failures), (2, 2), "{run:?}");
        let run = runner.python_user_tests(good, &test_material(cls, false)).await.unwrap().expect("tests ran");
        assert_eq!((run.ran, run.failures), (2, 0), "{run:?}");
    }

    #[test]
    fn reads_examples_from_a_stubs_docstring() {
        let stub = concat!(
            "Write this function:\n```python\n",
            "def will_it_fly(q, w):\n    '''\n    Example:\n",
            "    will_it_fly([1, 2], 5) \u{279e} False\n",
            "    will_it_fly([3], 5) \u{279e} True\n    '''\n\n",
            "def fruit(s, n):\n    \"\"\"fruit(\"5 apples and 6 oranges\", 19) ->19 - 5 - 6 = 8\n",
            "    fruit(\"2 apples\", 3) == 1.\n",
            "    is_power(1, 4) => true\n",
            "    other(2) == 3\n",
            "    >>> fruit(\"0 apples\", 1)\n    1\n    \"\"\"\n```"
        );
        let m = test_material(stub, true);
        let pairs: Vec<(&str, &str)> = m.expectations.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        assert_eq!(
            pairs,
            [("will_it_fly([1, 2], 5)", "False"), ("will_it_fly([3], 5)", "True"), ("fruit(\"5 apples and 6 oranges\", 19)", "8"), ("fruit(\"2 apples\", 3)", "1.")],
            "only calls to functions the stub defines, cleaned to Python values; doctest lines are left to the doctest runner"
        );
        // The doctest line still makes the block itself test material.
        assert_eq!(m.blocks.len(), 1);
        // In a bug report the quoted code is the buggy one: its docstring is not read as tests.
        assert!(test_material(stub, false).expectations.is_empty());
        assert_eq!(example_value("1 + 9 + 0 + 0 = 10").as_deref(), Some("10"));
        assert_eq!(example_value("x <= 3").as_deref(), Some("x <= 3"));
        assert_eq!(example_value("\"a = b\"").as_deref(), Some("\"a = b\""));
        assert_eq!(example_value("[1, 2]  # sorted").as_deref(), Some("[1, 2]"));
        // A full stop after a number is kept: `1.` is the float 1.0, which equals 1.
        assert_eq!(example_value("True.").as_deref(), Some("True"));
    }

    #[tokio::test]
    async fn docstring_examples_judge_a_solution() {
        let runner = CodeRunner::new(Sandbox::detect(&[]));
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        let stub = concat!(
            "```python\ndef double_the_difference(lst):\n    '''\n",
            "    double_the_difference([1, 3, 2, 0]) == 1 + 9 + 0 + 0 = 10\n",
            "    double_the_difference([-1, -2, 0]) == 0\n",
            "    double_the_difference([9, -2]) == 81\n",
            "    is_happy(a) => False\n    '''\n```"
        );
        let material = test_material(stub, true);
        let good = "def double_the_difference(lst):\n    return sum(x * x for x in lst if isinstance(x, int) and x > 0 and x % 2 == 1)\n";
        let run = runner.python_user_tests(good, &material).await.unwrap().expect("tests ran");
        // `is_happy(a)` calls nothing the stub defines: it is not read as a test at all.
        assert_eq!((run.ran, run.failures), (3, 0), "{run:?}");
        // A doctest that ends its docstring: the closing quotes are not part of its output.
        let doctests = test_material("```python\ndef inc(x):\n    \"\"\"\n    >>> inc(1)\n    2\n    >>> inc(2)\n    3\n    \"\"\"\n\ndef dec(x):\n    '''\n    >>> dec(3)\n    2'''\n```", true);
        let run = runner.python_user_tests("def inc(x):\n    return x + 1\n\ndef dec(x):\n    return x - 1\n", &doctests).await.unwrap().expect("tests ran");
        assert_eq!((run.ran, run.failures), (3, 0), "{run:?}");
        // Informal containers in a stated example: `(\"Venus\")` for a one-item tuple, a list for a tuple.
        let planets = test_material("```python\ndef bf(a, b):\n    '''\n    bf(\"Earth\", \"Mercury\") ==> (\"Venus\")\n    bf(\"Mars\", \"Earth\") ==> [\"Mars\"]\n    '''\n```", true);
        let tuple_fn = "def bf(a, b):\n    return ('Venus',) if a == 'Earth' else ('Mars',)\n";
        let run = runner.python_user_tests(tuple_fn, &planets).await.unwrap().expect("tests ran");
        assert_eq!((run.ran, run.failures), (2, 0), "{run:?}");
        let exact = test_material("```python\nassert bf('Earth', 'Mercury') == ['Venus']\n```", false);
        let run = runner.python_user_tests(tuple_fn, &exact).await.unwrap().expect("tests ran");
        assert_eq!((run.ran, run.failures), (1, 1), "a written assert keeps Python's equality: {run:?}");
        let bad = "def double_the_difference(lst):\n    return sum(x * x for x in lst)\n";
        let run = runner.python_user_tests(bad, &material).await.unwrap().expect("tests ran");
        assert_eq!((run.ran, run.failures), (3, 3), "{run:?}");
        assert!(run.failed.iter().any(|f| f.contains("double_the_difference([1, 3, 2, 0]) returned 14, expected 10")), "{run:?}");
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
