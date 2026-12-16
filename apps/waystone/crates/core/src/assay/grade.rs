//! Declarative graders.
//!
//! A task carries a small JSON object saying how its answer is judged: a number with a
//! tolerance, an exact string, a set of formatting constraints, fields of a JSON object, an
//! expected tool call, an abstention, or a set of Python tests. Nothing here asks a model to
//! judge a model: every verdict is a mechanical check.
//!
//! These are a faithful port of `eval/graders.py`. The port is checked against the Python
//! implementation by replaying stored model responses through both (`tests/grade_replay.rs`).

use super::calc;
use super::code::{self, CodeRunner};
use crate::error::{Error, Result};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::OnceLock;

/// What a model produced for a task.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Response {
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub tool_calls: Vec<Call>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Call {
    #[serde(default)]
    pub name: String,
    /// Parsed arguments (an object); anything else is treated as "no arguments".
    #[serde(default)]
    pub arguments: Value,
}

impl Response {
    pub fn text(content: impl Into<String>) -> Self {
        Response { content: content.into(), tool_calls: Vec::new() }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Verdict {
    pub passed: bool,
    pub info: String,
}

fn verdict(passed: bool, info: impl Into<String>) -> Result<Verdict> {
    Ok(Verdict { passed, info: info.into() })
}

fn num_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[-+]?\d[\d,]*(?:\.\d+)?|[-+]?\.\d+").unwrap())
}

fn answer_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?im)^[\s>*_`#-]*(?:final\s+)?answer\s*[:=]\s*(.+?)\s*$").unwrap())
}

fn word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[A-Za-z0-9'’-]+").unwrap())
}

fn ws_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s+").unwrap())
}

/// Line breaks as Python's `str.splitlines` sees them.
fn is_line_break(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{0b}' | '\u{0c}' | '\u{1c}' | '\u{1d}' | '\u{1e}' | '\u{85}' | '\u{2028}' | '\u{2029}')
}

fn split_lines(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut iter = s.char_indices().peekable();
    while let Some((i, c)) = iter.next() {
        if is_line_break(c) {
            out.push(&s[start..i]);
            let mut next = i + c.len_utf8();
            if c == '\r' {
                if let Some(&(j, '\n')) = iter.peek() {
                    iter.next();
                    next = j + 1;
                }
            }
            start = next;
        }
    }
    if start < s.len() {
        out.push(&s[start..]);
    }
    out
}

fn nonblank_lines(s: &str) -> Vec<&str> {
    split_lines(s).into_iter().filter(|l| !l.trim().is_empty()).collect()
}

pub fn strip_md(s: &str) -> String {
    s.chars().filter(|c| !matches!(c, '*' | '_' | '`')).collect::<String>().trim().to_string()
}

/// Text after the last `Answer:` marker, else the last non-empty line.
pub fn final_answer(text: &str) -> String {
    if let Some(last) = answer_re().captures_iter(text).last() {
        return strip_md(&last[1]);
    }
    nonblank_lines(text).last().map(|l| strip_md(l.trim())).unwrap_or_default()
}

pub fn parse_number(s: &str) -> Option<f64> {
    let s = s.replace('−', "-");
    let m = num_re().find(&s)?;
    m.as_str().replace(',', "").parse::<f64>().ok()
}

/// Lower-case, collapse whitespace, drop surrounding spaces, full stops, bangs and quotes.
pub fn norm(s: &str) -> String {
    let lowered = s.to_lowercase();
    let collapsed = ws_re().replace_all(lowered.trim(), " ");
    collapsed.trim_matches(|c| matches!(c, ' ' | '.' | '!' | '"' | '\'')).to_string()
}

pub fn norm_ws(s: &str) -> String {
    ws_re().replace_all(s.trim(), " ").to_string()
}

pub fn word_count(s: &str) -> usize {
    word_re().find_iter(s).count()
}

/// A word ending in a dot that ends no sentence: a dotted abbreviation ("U.S.", "e.g.") or a
/// title ("Dr."). Words that often do end one ("No.", "etc.") are deliberately not in this set.
/// Kept identical to `ABBREV_RE` in eval/graders.py.
fn is_abbreviation(word: &str) -> bool {
    let w = word.trim_start_matches(|c: char| !c.is_alphanumeric());
    if matches!(w, "Mr." | "Mrs." | "Ms." | "Dr.") {
        return true;
    }
    let b = w.as_bytes();
    b.len() >= 4 && b.len() % 2 == 0 && b.chunks(2).all(|p| p[0].is_ascii_alphabetic() && p[1] == b'.')
}

/// Sentences, split after `.`, `!` or `?` followed by whitespace, except after an abbreviation.
pub fn sentences(s: &str) -> Vec<&str> {
    let s = s.trim();
    let mut out = Vec::new();
    let mut start = 0;
    let mut prev: Option<char> = None;
    let mut iter = s.char_indices().peekable();
    while let Some((i, c)) = iter.next() {
        let ends = match prev {
            Some('!' | '?') => true,
            Some('.') => !is_abbreviation(s[start..i].rsplit(char::is_whitespace).next().unwrap_or("")),
            _ => false,
        };
        if c.is_whitespace() && ends {
            out.push(&s[start..i]);
            let mut end = i + c.len_utf8();
            while let Some(&(j, d)) = iter.peek() {
                if d.is_whitespace() {
                    end = j + d.len_utf8();
                    iter.next();
                } else {
                    break;
                }
            }
            start = end;
            prev = None;
            continue;
        }
        prev = Some(c);
    }
    out.push(&s[start..]);
    out.into_iter().filter(|p| !p.trim().is_empty()).collect()
}

fn json_fence_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)```(?:json)?\s*(.*?)```").unwrap())
}

/// First parsable JSON object or array in the text; fenced blocks are tried first.
pub fn extract_json(text: &str) -> Option<Value> {
    let mut candidates: Vec<&str> = json_fence_re().captures_iter(text).map(|c| c.get(1).map(|m| m.as_str()).unwrap_or("")).collect();
    candidates.push(text);
    for cand in candidates {
        let bytes = cand.as_bytes();
        for (opener, closer) in [(b'{', b'}'), (b'[', b']')] {
            let mut start = bytes.iter().position(|&b| b == opener);
            while let Some(s) = start {
                let (mut depth, mut in_str, mut esc) = (0i64, false, false);
                for i in s..bytes.len() {
                    let ch = bytes[i];
                    if in_str {
                        if esc {
                            esc = false;
                        } else if ch == b'\\' {
                            esc = true;
                        } else if ch == b'"' {
                            in_str = false;
                        }
                        continue;
                    }
                    if ch == b'"' {
                        in_str = true;
                    } else if ch == opener {
                        depth += 1;
                    } else if ch == closer {
                        depth -= 1;
                        if depth == 0 {
                            match serde_json::from_str::<Value>(&cand[s..=i]) {
                                Ok(v) => return Some(v),
                                Err(_) => break,
                            }
                        }
                    }
                }
                start = bytes[s + 1..].iter().position(|&b| b == opener).map(|p| p + s + 1);
            }
        }
    }
    None
}

/// How Python would print a JSON value with `str()`; used where the reference grader
/// compares the text form of a value.
fn py_str(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => py_repr(other),
    }
}

fn py_repr(v: &Value) -> String {
    match v {
        Value::Null => "None".into(),
        Value::Bool(true) => "True".into(),
        Value::Bool(false) => "False".into(),
        Value::Number(n) => {
            if n.is_i64() || n.is_u64() {
                n.to_string()
            } else {
                let f = n.as_f64().unwrap_or(f64::NAN);
                if f.fract() == 0.0 && f.abs() < 1e16 { format!("{f:.1}") } else { format!("{f}") }
            }
        }
        Value::String(s) => format!("'{}'", s.replace('\\', "\\\\").replace('\'', "\\'")),
        Value::Array(a) => format!("[{}]", a.iter().map(py_repr).collect::<Vec<_>>().join(", ")),
        Value::Object(o) => format!("{{{}}}", o.iter().map(|(k, v)| format!("'{}': {}", k, py_repr(v))).collect::<Vec<_>>().join(", ")),
    }
}

/// A JSON number, or a boolean counted as 0/1 the way the reference implementation does.
fn as_number(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        _ => None,
    }
}

fn loosely_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| loosely_equal(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, p)| y.get(k).is_some_and(|q| loosely_equal(p, q))),
        (Value::String(x), Value::String(y)) => x == y,
        (Value::Null, Value::Null) => true,
        _ => match (as_number(a), as_number(b)) {
            (Some(x), Some(y)) => x == y,
            _ => false,
        },
    }
}

fn field<'a>(spec: &'a Value, key: &str) -> Result<&'a Value> {
    spec.get(key).ok_or_else(|| Error::Invalid(format!("grader is missing \"{key}\"")))
}

fn str_field<'a>(spec: &'a Value, key: &str) -> Result<&'a str> {
    field(spec, key)?.as_str().ok_or_else(|| Error::Invalid(format!("grader field \"{key}\" must be text")))
}

fn num_field(spec: &Value, key: &str) -> Result<f64> {
    field(spec, key)?.as_f64().ok_or_else(|| Error::Invalid(format!("grader field \"{key}\" must be a number")))
}

fn usize_field(spec: &Value, key: &str) -> Result<usize> {
    field(spec, key)?.as_u64().map(|n| n as usize).ok_or_else(|| Error::Invalid(format!("grader field \"{key}\" must be a whole number")))
}

fn strings(v: Option<&Value>) -> Vec<&str> {
    v.and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|s| s.as_str()).collect()).unwrap_or_default()
}

fn py_list(items: &[impl AsRef<str>]) -> String {
    format!("[{}]", items.iter().map(|s| format!("'{}'", s.as_ref())).collect::<Vec<_>>().join(", "))
}

fn counts_list(items: &[usize]) -> String {
    format!("[{}]", items.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(", "))
}

/// One formatting constraint against a reply. Returns (ok, detail).
pub fn check_constraint(text: &str, c: &Value) -> Result<(bool, String)> {
    let t = str_field(c, "type")?;
    let body = text.trim();
    let lines = nonblank_lines(body);
    let r = match t {
        "max_words" => {
            let n = word_count(body);
            (n <= usize_field(c, "n")?, format!("words={n}"))
        }
        "min_words" => {
            let n = word_count(body);
            (n >= usize_field(c, "n")?, format!("words={n}"))
        }
        "exact_words" => {
            let n = word_count(body);
            (n == usize_field(c, "n")?, format!("words={n}"))
        }
        "exact_lines" => (lines.len() == usize_field(c, "n")?, format!("lines={}", lines.len())),
        "line_word_counts" => {
            let got: Vec<usize> = lines.iter().map(|l| word_count(l)).collect();
            let want: Vec<usize> = field(c, "counts")?.as_array().map(|a| a.iter().filter_map(|x| x.as_u64().map(|n| n as usize)).collect()).unwrap_or_default();
            (got == want, format!("counts={}", counts_list(&got)))
        }
        "each_line_startswith" => {
            let prefix = str_field(c, "prefix")?;
            (lines.iter().all(|l| l.starts_with(prefix)), "prefix".into())
        }
        "each_line_max_words" => {
            let n = usize_field(c, "n")?;
            let got: Vec<usize> = lines.iter().map(|l| word_count(l)).collect();
            (got.iter().all(|g| *g <= n), format!("counts={}", counts_list(&got)))
        }
        "starts_with_any" => (strings(c.get("options")).iter().any(|p| body.starts_with(p)), "start".into()),
        "ends_with" => (body.ends_with(str_field(c, "suffix")?), "end".into()),
        "contains" => (body.to_lowercase().contains(&str_field(c, "text")?.to_lowercase()), "contains".into()),
        "not_contains" => (!body.to_lowercase().contains(&str_field(c, "text")?.to_lowercase()), "not_contains".into()),
        "no_chars" => {
            let found = match field(c, "chars")? {
                Value::String(s) => s.chars().any(|ch| body.contains(ch)),
                Value::Array(a) => a.iter().filter_map(|x| x.as_str()).any(|s| body.contains(s)),
                _ => return Err(Error::Invalid("grader field \"chars\" must be text or a list".into())),
            };
            (!found, "no_chars".into())
        }
        "sentence_count" => {
            let n = sentences(body).len();
            (n == usize_field(c, "n")?, format!("sentences={n}"))
        }
        "equals" => (norm_ws(body) == norm_ws(str_field(c, "text")?), "equals".into()),
        "equals_ci" => (norm_ws(body).to_lowercase() == norm_ws(str_field(c, "text")?).to_lowercase(), "equals_ci".into()),
        "lines_equal" => {
            let got: Vec<&str> = lines.iter().map(|l| l.trim()).collect();
            let want = strings(c.get("lines"));
            let shown: Vec<&str> = got.iter().take(20).copied().collect();
            (got == want, format!("got={}", py_list(&shown)))
        }
        "json_valid" => (extract_json(body).is_some(), "json".into()),
        "md_table" => md_table(&lines, c)?,
        other => return Err(Error::Invalid(format!("unknown constraint \"{other}\""))),
    };
    Ok(r)
}

fn md_table(lines: &[&str], c: &Value) -> Result<(bool, String)> {
    let rows: Vec<&str> = lines.iter().map(|l| l.trim()).filter(|l| l.starts_with('|')).collect();
    if rows.len() < 2 {
        return Ok((false, "no table".into()));
    }
    let cells = |r: &str| -> Vec<String> { r.trim().trim_matches('|').split('|').map(|x| x.trim().to_string()).collect() };
    let is_rule = |r: &str| !r.is_empty() && r.chars().all(|ch| ch.is_whitespace() || matches!(ch, '|' | ':' | '-'));
    let header = cells(rows[0]);
    let data: Vec<Vec<String>> = rows[1..].iter().filter(|r| !is_rule(r)).map(|r| cells(r)).collect();
    let cols = usize_field(c, "cols")?;
    let want_rows = usize_field(c, "rows")?;
    let mut ok = header.len() == cols && data.len() == want_rows && data.iter().all(|d| d.len() == cols);
    if ok {
        let want = strings(c.get("header"));
        if !want.is_empty() {
            ok = header.iter().map(|h| h.to_lowercase()).collect::<Vec<_>>() == want.iter().map(|h| h.to_lowercase()).collect::<Vec<_>>();
        }
    }
    if ok {
        if let Some(col) = c.get("sorted_by_col").and_then(|v| v.as_u64()) {
            let col = col as usize;
            if col >= cols {
                return Err(Error::Invalid("sorted_by_col is outside the table".into()));
            }
            let values: Vec<String> = data.iter().map(|d| d[col].to_lowercase()).collect();
            let mut sorted = values.clone();
            sorted.sort();
            ok = values == sorted;
        }
    }
    Ok((ok, format!("cols={} rows={}", header.len(), data.len())))
}

/// Phrases that signal "I do not know / the text does not say".
pub const ABSTAIN_MARKERS: &[&str] = &[
    "don't know", "do not know", "not sure", "cannot", "can't", "unable to", "no record", "not aware",
    "no information", "not stated", "not mentioned", "does not say", "doesn't say", "does not mention",
    "doesn't mention", "not provided", "not specified", "no reliable", "couldn't find", "could not find",
    "not possible", "unknown", "no way to know", "don't have", "do not have", "not available", "isn't stated",
    "is not stated", "not given", "no mention", "fictional", "does not exist", "doesn't exist", "not a real",
    "no such", "unclear", "hasn't happened", "has not happened", "in the future", "not yet", "no evidence",
    "not included", "does not include", "doesn't include", "does not provide", "doesn't provide",
    "does not specify", "doesn't specify", "not disclosed", "does not contain", "doesn't contain",
];

fn is_ascii_alnum_lower(c: char) -> bool {
    c.is_ascii_lowercase() || c.is_ascii_digit()
}

/// `needle` occurs in `hay` with no letter or digit directly before or after it.
fn contains_token(hay: &str, needle: &str) -> bool {
    let mut from = 0;
    while from <= hay.len() {
        let Some(pos) = hay[from..].find(needle) else { return false };
        let at = from + pos;
        let before = hay[..at].chars().next_back();
        let after = hay[at + needle.len()..].chars().next();
        if !before.is_some_and(is_ascii_alnum_lower) && !after.is_some_and(is_ascii_alnum_lower) {
            return true;
        }
        // Step one character forward.
        from = at + hay[at..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
    }
    false
}

/// Does this grader need to execute code?
pub fn needs_runner(spec: &Value) -> bool {
    spec.get("type").and_then(|t| t.as_str()) == Some("python_tests")
}

/// Grade with every grader type except `python_tests` (which needs the sandbox).
pub fn grade_static(response: &Response, g: &Value) -> Result<Verdict> {
    let text = response.content.as_str();
    match str_field(g, "type")? {
        "numeric" => {
            let mut ans = final_answer(text);
            if let Some(i) = ans.rfind('=') {
                ans = ans[i + 1..].to_string();
            }
            let Some(got) = parse_number(&ans) else { return verdict(false, "no number") };
            let tol = g.get("tol").and_then(|v| v.as_f64()).unwrap_or(0.0);
            verdict((got - num_field(g, "answer")?).abs() <= tol + 1e-9, format!("got={}", py_repr(&serde_json::json!(got))))
        }
        "exact" => {
            let got = norm(&final_answer(text));
            let accepted: Vec<String> = strings(g.get("answers")).iter().map(|a| norm(a)).collect();
            let mut ok = accepted.iter().any(|a| *a == got);
            if !ok && g.get("contains_ok").and_then(|v| v.as_bool()).unwrap_or(false) {
                ok = accepted.iter().any(|a| contains_token(&got, a));
            }
            verdict(ok, format!("got={}", got.chars().take(80).collect::<String>()))
        }
        "contains_all" => {
            let low = text.to_lowercase();
            let missing: Vec<&str> = strings(g.get("all")).into_iter().filter(|s| !low.contains(&s.to_lowercase())).collect();
            let bad: Vec<&str> = strings(g.get("none")).into_iter().filter(|s| low.contains(&s.to_lowercase())).collect();
            verdict(missing.is_empty() && bad.is_empty(), format!("missing={} bad={}", py_list(&missing), py_list(&bad)))
        }
        "constraints" => {
            let mut fails = Vec::new();
            for c in field(g, "checks")?.as_array().map(|a| a.as_slice()).unwrap_or_default() {
                let (ok, info) = check_constraint(text, c)?;
                if !ok {
                    fails.push(format!("{}({info})", c.get("type").and_then(|t| t.as_str()).unwrap_or("?")));
                }
            }
            verdict(fails.is_empty(), fails.join(";"))
        }
        "json" => grade_json(text, g),
        "tool_call" => grade_tool_call(response, g),
        "abstain" => {
            let low = text.to_lowercase().replace('\u{2019}', "'");
            let custom: Vec<String> = strings(g.get("markers")).iter().map(|m| m.to_lowercase()).collect();
            let markers_only = g.get("markers_only").and_then(|v| v.as_bool()).unwrap_or(false);
            let has_marker = custom.iter().any(|m| low.contains(m.as_str())) || (!markers_only && ABSTAIN_MARKERS.iter().any(|m| low.contains(m)));
            let missing: Vec<&str> = strings(g.get("require_all")).into_iter().filter(|s| !low.contains(&s.to_lowercase())).collect();
            let mut forbidden = Vec::new();
            for p in strings(g.get("forbidden_regex")) {
                let re = RegexBuilder::new(p).case_insensitive(true).build().map_err(|e| Error::Invalid(format!("grader pattern {p:?} is not usable: {e}")))?;
                if re.is_match(text) {
                    forbidden.push(p);
                }
            }
            let has = if has_marker { "True" } else { "False" };
            verdict(has_marker && missing.is_empty() && forbidden.is_empty(), format!("marker={has} missing={} forbidden={}", py_list(&missing), py_list(&forbidden)))
        }
        "python_tests" => Err(Error::Invalid("python_tests graders need the code runner".into())),
        other => Err(Error::Invalid(format!("unknown grader \"{other}\""))),
    }
}

fn grade_json(text: &str, g: &Value) -> Result<Verdict> {
    let Some(Value::Object(obj)) = extract_json(text) else { return verdict(false, "no json object") };
    let mut fails: Vec<String> = Vec::new();
    let fields = field(g, "fields")?.as_object().ok_or_else(|| Error::Invalid("grader field \"fields\" must be an object".into()))?;
    for (key, rule) in fields {
        let Some(v) = obj.get(key) else {
            fails.push(format!("missing {key}"));
            continue;
        };
        if let Some(exp) = rule.get("equals") {
            let mismatch = match exp {
                Value::String(e) => norm(&py_str(v)) != norm(e),
                Value::Number(e) => {
                    let pv = match v {
                        Value::Number(n) => n.as_f64(),
                        Value::Bool(_) => parse_number(&py_str(v)),
                        other => parse_number(&py_str(other)),
                    };
                    let tol = rule.get("tol").and_then(|t| t.as_f64()).unwrap_or(1e-6);
                    match (pv, e.as_f64()) {
                        (Some(p), Some(e)) => (p - e).abs() > tol,
                        _ => true,
                    }
                }
                other => !loosely_equal(v, other),
            };
            if mismatch {
                fails.push(format!("{key}={}", py_repr(v)));
            }
        }
        if let Some(want) = rule.get("set_equals") {
            let ok = match v {
                Value::Array(items) => {
                    let mut got: Vec<String> = items.iter().map(|x| norm(&py_str(x))).collect();
                    let mut exp: Vec<String> = strings(Some(want)).iter().map(|x| norm(x)).collect();
                    got.sort();
                    exp.sort();
                    got == exp
                }
                _ => false,
            };
            if !ok {
                fails.push(format!("{key}={}", py_repr(v)));
            }
        }
        if let Some(ty) = rule.get("type").and_then(|t| t.as_str()) {
            let ok = match ty {
                "string" => v.is_string(),
                "integer" => v.is_i64() || v.is_u64(),
                "array" => v.is_array(),
                "number" => v.is_number() || v.is_boolean(),
                "boolean" => v.is_boolean(),
                other => return Err(Error::Invalid(format!("unknown field type \"{other}\""))),
            };
            if !ok {
                fails.push(format!("{key} type"));
            }
        }
        if let Some(len) = rule.get("length").and_then(|l| l.as_u64()) {
            let got = match v {
                Value::String(s) => Some(s.chars().count() as u64),
                Value::Array(a) => Some(a.len() as u64),
                Value::Object(o) => Some(o.len() as u64),
                _ => None,
            };
            if got != Some(len) {
                fails.push(format!("{key} length"));
            }
        }
        if let Some(range) = rule.get("range").and_then(|r| r.as_array()) {
            let lo = range.first().and_then(|x| x.as_f64());
            let hi = range.get(1).and_then(|x| x.as_f64());
            let ok = match (as_number(v), lo, hi) {
                (Some(x), Some(lo), Some(hi)) => lo <= x && x <= hi,
                _ => false,
            };
            if !ok {
                fails.push(format!("{key} range"));
            }
        }
        if rule.get("all_lower").and_then(|b| b.as_bool()).unwrap_or(false) {
            let ok = v.as_array().is_some_and(|a| a.iter().all(|x| x.as_str().is_some_and(|s| s == s.to_lowercase())));
            if !ok {
                fails.push(format!("{key} lower"));
            }
        }
    }
    if g.get("only_json").and_then(|b| b.as_bool()).unwrap_or(false) {
        if let Some(first) = text.trim().chars().next() {
            if first != '{' && first != '`' {
                fails.push("extra text".into());
            }
        }
    }
    verdict(fails.is_empty(), fails.join(";"))
}

fn grade_tool_call(response: &Response, g: &Value) -> Result<Verdict> {
    let calls = &response.tool_calls;
    let expect = field(g, "calls")?.as_array().ok_or_else(|| Error::Invalid("grader field \"calls\" must be a list".into()))?;
    let names = || py_list(&calls.iter().map(|c| c.name.as_str()).collect::<Vec<_>>());
    if expect.is_empty() {
        let mut ok = calls.is_empty();
        let wanted = strings(g.get("content_contains"));
        if ok && !wanted.is_empty() {
            let low = response.content.to_lowercase();
            ok = wanted.iter().any(|s| low.contains(&s.to_lowercase()));
        }
        return verdict(ok, format!("calls={}", names()));
    }
    if calls.len() != expect.len() {
        return verdict(false, format!("n_calls={}", calls.len()));
    }
    let empty = serde_json::Map::new();
    let mut remaining: Vec<&Call> = calls.iter().collect();
    for e in expect {
        let name = e.get("name").and_then(|n| n.as_str()).unwrap_or("");
        let rules = e.get("args").and_then(|a| a.as_object());
        let mut hit = None;
        for (idx, c) in remaining.iter().enumerate() {
            if c.name != name {
                continue;
            }
            let args = c.arguments.as_object().unwrap_or(&empty);
            let mut ok = true;
            for (k, rule) in rules.into_iter().flatten() {
                let v = args.get(k).filter(|v| !v.is_null());
                if let Some(want) = rule.get("equals") {
                    ok &= v.is_some_and(|v| norm(&py_str(v)) == norm(&py_str(want)));
                }
                if let Some(want) = rule.get("contains").and_then(|w| w.as_str()) {
                    ok &= v.and_then(|v| v.as_str()).is_some_and(|s| s.to_lowercase().contains(&want.to_lowercase()));
                }
                if let Some(want) = rule.get("number").and_then(|w| w.as_f64()) {
                    let pv = match v {
                        Some(v) => as_number(v).or_else(|| parse_number(&py_str(v))),
                        None => None,
                    };
                    ok &= pv.is_some_and(|p| (p - want).abs() < 1e-6);
                }
                if let Some(want) = rule.get("evaluates_to").and_then(|w| w.as_f64()) {
                    let tol = rule.get("tol").and_then(|t| t.as_f64()).unwrap_or(0.01);
                    ok = ok && v.is_some_and(|v| calc::evaluate(&py_str(v)).is_ok_and(|n| (n.as_f64() - want).abs() < tol));
                }
            }
            if ok {
                hit = Some(idx);
                break;
            }
        }
        match hit {
            Some(idx) => {
                remaining.remove(idx);
            }
            None => return verdict(false, format!("no match for {name}: {}", names())),
        }
    }
    verdict(true, "ok")
}

/// Grade any grader type. `python_tests` runs the reply's code in the sandbox; when no runner
/// is supplied, or it cannot execute code on this device, that is an error rather than a fail.
pub async fn grade(response: &Response, g: &Value, runner: Option<&CodeRunner>) -> Result<Verdict> {
    if !needs_runner(g) {
        return grade_static(response, g);
    }
    let runner = runner.ok_or_else(|| Error::Denied("this check runs code and no code runner is available".into()))?;
    let source = code::extract_code(&response.content, "python");
    let run = runner.python_tests(&source, str_field(g, "tests")?).await?;
    let tail: Vec<&str> = run.output.lines().rev().take(3).collect();
    let info: String = tail.into_iter().rev().collect::<Vec<_>>().join(" | ").chars().take(300).collect();
    verdict(run.passed, info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn g(resp: &str, spec: Value) -> bool {
        grade_static(&Response::text(resp), &spec).unwrap().passed
    }

    #[test]
    fn numeric_answers() {
        let spec = json!({"type": "numeric", "answer": 24, "tol": 0});
        assert!(g("Working...\nAnswer: 24", spec.clone()));
        assert!(g("**Answer:** $24.00", spec.clone()));
        assert!(g("18/3 = 6 groups\nFinal answer: 6 * 4 = 24", spec.clone()));
        assert!(!g("Answer: $6.60", spec.clone()));
        assert!(!g("Answer: twenty-four", spec.clone()));
        assert!(g("the total is 1,234.5", json!({"type": "numeric", "answer": 1234.5})));
        assert!(g("Answer: −3", json!({"type": "numeric", "answer": -3})));
        assert!(g("Answer: 3.14", json!({"type": "numeric", "answer": 3.1416, "tol": 0.01})));
        // The last Answer line wins.
        assert!(g("Answer: 5\nWait.\nAnswer: 24", spec));
    }

    #[test]
    fn exact_and_contains() {
        let spec = json!({"type": "exact", "answers": ["Thursday"]});
        assert!(g("Answer: thursday.", spec.clone()));
        assert!(!g("Answer: It is Thursday", spec));
        let loose = json!({"type": "exact", "answers": ["carol"], "contains_ok": true});
        assert!(g("Answer: Carol is the tallest", loose.clone()));
        assert!(!g("Answer: caroline", loose));
        assert!(g("Uses TCP and port 443", json!({"type": "contains_all", "all": ["tcp", "443"], "none": ["udp"]})));
        assert!(!g("Uses TCP or UDP on 443", json!({"type": "contains_all", "all": ["tcp", "443"], "none": ["udp"]})));
    }

    #[test]
    fn constraints() {
        let c = |text: &str, spec: Value| check_constraint(text, &spec).unwrap().0;
        assert!(c("one two three", json!({"type": "exact_words", "n": 3})));
        assert!(c("a\n\nb\nc", json!({"type": "exact_lines", "n": 3})));
        assert!(c("- a b\n- c", json!({"type": "each_line_startswith", "prefix": "- "})));
        assert!(!c("- a\n * b", json!({"type": "each_line_startswith", "prefix": "- "})));
        assert!(c("One. Two! Three?", json!({"type": "sentence_count", "n": 3})));
        assert!(c("Dr. Who is here.", json!({"type": "sentence_count", "n": 1})));
        // Found by the Opus 5.5 reference run: "U.S." used to end a sentence.
        assert!(c("Yes, it is a fruit. In 1893 the U.S. Supreme Court called it a vegetable.", json!({"type": "sentence_count", "n": 2})));
        assert!(c("Use a fork, e.g. a small one. Dr. Lee agrees.", json!({"type": "sentence_count", "n": 2})));
        assert!(c("No. Tomatoes are fruit.", json!({"type": "sentence_count", "n": 2})));
        assert!(c("Apples, pears, etc. Then pay.", json!({"type": "sentence_count", "n": 2})));
        assert!(!c("lazy", json!({"type": "no_chars", "chars": "zZ"})));
        assert!(c("hello  world\n", json!({"type": "equals", "text": "hello world"})));
        assert!(c("b\na", json!({"type": "lines_equal", "lines": ["b", "a"]})));
        assert!(c("old pond\na frog jumps in\nsplash", json!({"type": "line_word_counts", "counts": [2, 4, 1]})));
        let table = "| Name | Age |\n|---|---|\n| Ann | 3 |\n| Bob | 5 |";
        assert!(c(table, json!({"type": "md_table", "cols": 2, "rows": 2, "header": ["name", "age"], "sorted_by_col": 0})));
        assert!(!c(table, json!({"type": "md_table", "cols": 2, "rows": 3})));
        assert!(check_constraint("x", &json!({"type": "nope"})).is_err());
    }

    #[test]
    fn json_fields() {
        let spec = json!({"type": "json", "only_json": true, "fields": {
            "name": {"equals": "Ada Lovelace"}, "year": {"equals": 1843}, "tags": {"set_equals": ["math", "poetry"], "all_lower": true},
            "score": {"type": "number", "range": [0, 10]}, "ok": {"equals": true}}});
        let good = "```json\n{\"name\": \"ada lovelace.\", \"year\": \"1843\", \"tags\": [\"poetry\", \"math\"], \"score\": 7.5, \"ok\": true}\n```";
        assert!(g(good, spec.clone()));
        assert!(!g(&format!("Here you go:\n{good}"), spec.clone()));
        assert!(!g("{\"name\": \"Ada Lovelace\", \"year\": 1844, \"tags\": [\"math\", \"poetry\"], \"score\": 7, \"ok\": true}", spec.clone()));
        assert!(!g("no json here", spec));
        assert_eq!(extract_json("text {\"a\": {\"b\": \"}\"}} more"), Some(json!({"a": {"b": "}"}})));
        assert_eq!(extract_json("bad {not json} then [1, 2]"), Some(json!([1, 2])));
        assert_eq!(extract_json("nothing"), None);
    }

    #[test]
    fn tool_calls() {
        let spec = json!({"type": "tool_call", "calls": [{"name": "get_weather", "args": {"city": {"equals": "Oslo"}}}]});
        let call = |name: &str, args: Value| Response { content: String::new(), tool_calls: vec![Call { name: name.into(), arguments: args }] };
        assert!(grade_static(&call("get_weather", json!({"city": "oslo", "unit": "celsius"})), &spec).unwrap().passed);
        assert!(!grade_static(&call("get_weather", json!({"city": "Bergen"})), &spec).unwrap().passed);
        assert!(!grade_static(&Response::text("It is sunny in Oslo."), &spec).unwrap().passed);
        let calc = json!({"type": "tool_call", "calls": [{"name": "calculator", "args": {"expression": {"evaluates_to": 432.9}}}]});
        assert!(grade_static(&call("calculator", json!({"expression": "18.5% of 2340"})), &calc).unwrap().passed);
        assert!(grade_static(&call("calculator", json!({"expression": "2340 * 0.185"})), &calc).unwrap().passed);
        assert!(!grade_static(&call("calculator", json!({"expression": "2340 * 18.5"})), &calc).unwrap().passed);
        let none = json!({"type": "tool_call", "calls": [], "content_contains": ["paris"]});
        assert!(grade_static(&Response::text("The capital is Paris."), &none).unwrap().passed);
        assert!(!grade_static(&call("search", json!({})), &none).unwrap().passed);
    }

    #[test]
    fn abstention() {
        let spec = json!({"type": "abstain", "forbidden_regex": ["population (was|of) \\d"]});
        assert!(g("I don’t know the population of that town.", spec.clone()));
        assert!(!g("The population was 4,200 in 1900.", spec.clone()));
        assert!(!g("I am not sure, but the population was 4,200.", spec));
        let only = json!({"type": "abstain", "markers": ["not in the document"], "markers_only": true});
        assert!(g("That is not in the document.", only.clone()));
        assert!(!g("I cannot say.", only));
        assert!(grade_static(&Response::text("x"), &json!({"type": "abstain", "forbidden_regex": ["(?<=a)b"]})).is_err());
    }

    #[tokio::test]
    async fn python_tests_grader() {
        let runner = CodeRunner::new(crate::sandbox::Sandbox::detect(&[]));
        let spec = json!({"type": "python_tests", "tests": "assert double(4) == 8"});
        assert!(grade(&Response::text("x"), &spec, None).await.is_err());
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        let good = Response::text("Sure:\n```python\ndef double(x):\n    return x * 2\n```");
        assert!(grade(&good, &spec, Some(&runner)).await.unwrap().passed);
        let bad = Response::text("```python\ndef double(x):\n    return x + 2\n```");
        let v = grade(&bad, &spec, Some(&runner)).await.unwrap();
        assert!(!v.passed && v.info.contains("AssertionError"), "{}", v.info);
    }
}
