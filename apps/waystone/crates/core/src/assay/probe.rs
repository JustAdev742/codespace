//! Probes: tests a model writes from the request alone, run against candidate programs.
//!
//! Most requests for code carry no tests, so the only exact check ([`super::code::test_material`])
//! has nothing to run. A probe fills the gap. A model reads the request, never the code, and
//! writes test statements. Every candidate program then runs them in the sandbox, statement by
//! statement, and each outcome is recorded with the value the call actually returned.
//!
//! What a probe proves depends on how it fails:
//! * A **crash** is an error that is a bug whatever the specification says: `NameError`,
//!   `UnboundLocalError`, `TypeError`, `IndexError`, `KeyError`, `AttributeError`,
//!   `ZeroDivisionError`, `RecursionError`, an assertion inside the program, or a hang. It is
//!   firm evidence, and the program is sent back for repair with the traceback.
//! * A **mismatch** (a different value) or a **raised** error such as `ValueError` is only a
//!   disagreement with the test's author, who is a small model and may itself be wrong. It
//!   never becomes repair feedback, so a right program is not bent to fit a wrong test. It is
//!   used to choose between programs: the candidates whose results agree with the tests and
//!   with each other win ([`select`], after CodeT's dual execution agreement).
//! * A probe whose own expected value cannot be computed is **invalid** and is ignored.

use serde::{Deserialize, Serialize};

use super::code::extract_code;

/// Probe units are capped so that a talkative test writer cannot slow every check down.
pub const MAX_UNITS: usize = 14;

/// The instruction given to the model that writes probes. The request is quoted as data.
pub fn writer_prompt(request: &str, names: &[String]) -> (String, String) {
    let system = "You write tests for Python code from its specification alone. You never write the solution.".to_string();
    let target = if names.is_empty() { "the code it asks for".to_string() } else { names.iter().map(|n| format!("`{n}`")).collect::<Vec<_>>().join(", ") };
    let user = format!(
        "Here is a request for Python code:\n\n<request>\n{request}\n</request>\n\nWrite 6 to 10 tests for {target}, using only what the request states. \
Write each test as a plain `assert` statement, one per line, such as `assert name(args) == expected`. \
Where the request says an error must be raised, write `assert raises(ValueError, name, arg1, arg2)`; `raises` is provided. \
For a class, create the object and call its methods on the lines before an assert. \
Cover every example the request gives, ordinary cases, and each edge case it names. Work out each expected value carefully from the request. \
Reply with one ```python code block containing only the tests: no imports, no function definitions, no explanation."
    );
    (system, user)
}

/// The test statements in a writer's reply, ready to run. Lines that define functions or
/// import the solution are dropped; the rest is kept in order (setup lines included).
pub fn parse_reply(reply: &str) -> String {
    let code = extract_code(reply, "python");
    let mut kept: Vec<&str> = Vec::new();
    let mut units = 0;
    let mut skipping_def = false;
    for line in code.lines() {
        let trimmed = line.trim_start();
        let indented = line.len() != trimmed.len();
        if skipping_def {
            if indented || trimmed.is_empty() {
                continue;
            }
            skipping_def = false;
        }
        if trimmed.starts_with("def ") && !trimmed.starts_with("def test") {
            // A helper or, worse, a solution: never run the writer's own code as the subject.
            skipping_def = true;
            continue;
        }
        if trimmed.starts_with("from solution") || trimmed.starts_with("import solution") || trimmed.starts_with("import pytest") || trimmed.starts_with("if __name__") {
            continue;
        }
        if !indented && (trimmed.starts_with("assert ") || trimmed.starts_with("with ") || trimmed.starts_with("def test")) {
            units += 1;
            if units > MAX_UNITS {
                break;
            }
        }
        kept.push(line);
    }
    let mut out = kept.join("\n");
    out.push('\n');
    out
}

/// Test units in probe code: top-level asserts, `with` blocks and test functions.
pub fn count_units(probes: &str) -> usize {
    probes.lines().filter(|l| l.starts_with("assert ") || l.starts_with("with ") || l.starts_with("def test")).count()
}

/// How one probe unit went for one program.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Pass,
    Mismatch,
    Raised,
    Crash,
    Timeout,
    Invalid,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Outcome {
    pub status: Status,
    /// The value the program produced (canonical repr), or "raised <Error>".
    #[serde(default)]
    pub value: String,
    /// One line for a person: the call and what happened.
    #[serde(default)]
    pub detail: String,
}

/// One program's results on a probe set.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ProbeRun {
    /// Set when the program could not even be loaded (syntax error, crash at import).
    #[serde(default)]
    pub load: Option<String>,
    #[serde(default)]
    pub results: Vec<Outcome>,
}

impl ProbeRun {
    fn count(&self, statuses: &[Status]) -> usize {
        self.results.iter().filter(|o| statuses.contains(&o.status)).count()
    }
    pub fn passed(&self) -> usize {
        self.count(&[Status::Pass])
    }
    /// Firm failures: bugs whatever the specification says.
    pub fn crashes(&self) -> usize {
        self.count(&[Status::Crash, Status::Timeout])
    }
    /// Soft failures: disagreements with the probe's author.
    pub fn disagreements(&self) -> usize {
        self.count(&[Status::Mismatch, Status::Raised])
    }
    /// Units that were valid tests.
    pub fn valid(&self) -> usize {
        self.results.len() - self.count(&[Status::Invalid])
    }
    pub fn loaded(&self) -> bool {
        self.load.is_none()
    }
    /// The first firm failure, for feedback.
    pub fn first_crash(&self) -> Option<&Outcome> {
        self.results.iter().find(|o| matches!(o.status, Status::Crash | Status::Timeout))
    }
}

/// The Python that runs probe statements against `solution.py`, one unit at a time, and
/// prints the outcomes as JSON after `mark`. Probes arrive as a data file.
pub fn harness(mark: &str) -> String {
    HARNESS.replace("@@MARK@@", mark)
}

const HARNESS: &str = r#"import ast, json, math, signal, sys

STRUCTURAL = {"NameError", "UnboundLocalError", "TypeError", "AttributeError", "IndexError", "KeyError",
              "ZeroDivisionError", "RecursionError", "ImportError", "ModuleNotFoundError", "SyntaxError",
              "NotImplementedError", "AssertionError", "StopIteration", "OverflowError", "MemoryError"}

class _Timeout(BaseException):
    pass

def _alarm(*_):
    raise _Timeout()

signal.signal(signal.SIGALRM, _alarm)
sys.setrecursionlimit(3000)

def _canon(v, depth=0):
    if depth > 6:
        return "..."
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, float):
        if math.isnan(v) or math.isinf(v):
            return repr(v)
        return float("%.9g" % v)
    if isinstance(v, (int, str, bytes)):
        return v
    if isinstance(v, dict):
        items = [(_canon(k, depth + 1), _canon(x, depth + 1)) for k, x in v.items()]
        try:
            items.sort(key=repr)
        except Exception:
            pass
        return ("dict", tuple(items))
    if isinstance(v, (set, frozenset)):
        return ("set", tuple(sorted((_canon(x, depth + 1) for x in v), key=repr)))
    if isinstance(v, (list, tuple)):
        return (type(v).__name__, tuple(_canon(x, depth + 1) for x in v))
    try:
        if hasattr(v, "__dict__") and type(v).__repr__ is object.__repr__:
            return (type(v).__name__, _canon(vars(v), depth + 1))
    except Exception:
        pass
    return repr(v)

def _show(v):
    s = repr(_canon(v)) if not isinstance(v, (int, str, float, bool)) or v is None else repr(v)
    return s if len(s) <= 160 else s[:157] + "..."

def _same(a, b):
    try:
        if a == b:
            return True
    except Exception:
        return False
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
        return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)
    return False

def raises(exc, fn, *args, **kwargs):
    try:
        fn(*args, **kwargs)
    except exc:
        return True
    return False

class _RaisesContext:
    def __init__(self, exc, match=None):
        self.exc = exc
    def __enter__(self):
        return self
    def __exit__(self, kind, value, tb):
        if kind is None:
            raise AssertionError("did not raise " + getattr(self.exc, "__name__", str(self.exc)))
        return issubclass(kind, self.exc)

class pytest:
    raises = _RaisesContext

ns = {"raises": raises, "pytest": pytest, "__name__": "probe"}
out = {"load": None, "results": []}

try:
    signal.alarm(10)
    exec(compile(open("solution.py", encoding="utf-8").read(), "solution.py", "exec"), ns)
except _Timeout:
    out["load"] = "loading the code did not finish within 10 seconds"
except BaseException as e:
    out["load"] = type(e).__name__ + ": " + str(e)[:300]
finally:
    signal.alarm(0)

def _src(node):
    try:
        s = ast.unparse(node)
    except Exception:
        s = "?"
    return s if len(s) <= 120 else s[:117] + "..."

def _failed(rec, e, what):
    name = type(e).__name__
    rec["status"] = "crash" if name in STRUCTURAL else "raised"
    rec["value"] = "raised " + name
    rec["detail"] = what + " raised " + name + ": " + str(e)[:160]

def _run_unit(node):
    rec = {"status": "pass", "value": "", "detail": ""}
    if isinstance(node, ast.Assert):
        test = node.test
        if isinstance(test, ast.Compare) and len(test.ops) == 1 and isinstance(test.ops[0], ast.Eq):
            try:
                expected = eval(compile(ast.Expression(test.comparators[0]), "<probe>", "eval"), ns)
            except BaseException:
                return {"status": "invalid", "value": "", "detail": "the test's expected value could not be computed"}
            try:
                signal.alarm(3)
                actual = eval(compile(ast.Expression(test.left), "<probe>", "eval"), ns)
            except _Timeout:
                return {"status": "timeout", "value": "timeout", "detail": _src(test.left) + " did not finish within 3 seconds"}
            except BaseException as e:
                _failed(rec, e, _src(test.left))
                return rec
            finally:
                signal.alarm(0)
            rec["value"] = _show(actual)
            if not _same(actual, expected):
                rec["status"] = "mismatch"
                rec["detail"] = _src(test.left) + " returned " + rec["value"] + ", the test expected " + _show(expected)
            return rec
        try:
            signal.alarm(3)
            ok = eval(compile(ast.Expression(test), "<probe>", "eval"), ns)
        except _Timeout:
            return {"status": "timeout", "value": "timeout", "detail": _src(test) + " did not finish within 3 seconds"}
        except BaseException as e:
            _failed(rec, e, _src(test))
            return rec
        finally:
            signal.alarm(0)
        rec["value"] = "true" if ok else "false"
        if not ok:
            rec["status"] = "mismatch"
            rec["detail"] = _src(test) + " is false"
        return rec
    # A `with pytest.raises(...)` block or a test function: run it whole.
    try:
        signal.alarm(3)
        exec(compile(ast.Module(body=[node], type_ignores=[]), "<probe>", "exec"), ns)
        if isinstance(node, ast.FunctionDef):
            ns[node.name]()
        rec["value"] = "ok"
    except _Timeout:
        return {"status": "timeout", "value": "timeout", "detail": _src(node).splitlines()[0] + " did not finish within 3 seconds"}
    except AssertionError as e:
        rec["status"] = "mismatch"
        rec["value"] = "assertion"
        rec["detail"] = (_src(node).splitlines()[0] + ": " + str(e)[:160]).strip()
    except BaseException as e:
        _failed(rec, e, _src(node).splitlines()[0])
    finally:
        signal.alarm(0)
    return rec

if out["load"] is None:
    try:
        tree = ast.parse(open("probes.py", encoding="utf-8").read())
    except SyntaxError as e:
        tree = None
        out["probe_error"] = "the tests do not parse: " + str(e)[:200]
    for node in (tree.body if tree else []):
        if isinstance(node, (ast.Assert, ast.With)) or (isinstance(node, ast.FunctionDef) and node.name.startswith("test")):
            out["results"].append(_run_unit(node))
            continue
        if isinstance(node, (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.ClassDef)):
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                try:
                    exec(compile(ast.Module(body=[node], type_ignores=[]), "<probe>", "exec"), ns)
                except BaseException:
                    pass
            continue
        # Setup: create objects, call methods. A failure here is the program's when it
        # comes from calling the program; it is recorded as a unit of its own.
        try:
            signal.alarm(3)
            exec(compile(ast.Module(body=[node], type_ignores=[]), "<probe>", "exec"), ns)
        except _Timeout:
            out["results"].append({"status": "timeout", "value": "timeout", "detail": _src(node) + " did not finish within 3 seconds"})
        except BaseException as e:
            rec = {"status": "pass", "value": "", "detail": ""}
            _failed(rec, e, _src(node))
            out["results"].append(rec)
        finally:
            signal.alarm(0)

print("@@MARK@@" + json.dumps(out))
"#;

/// A candidate's place in the vote: how many others share its exact pass set, and how many
/// tests it passes (CodeT's dual agreement), with crashes and failed loads ruled out first.
#[derive(Debug, Clone, PartialEq)]
pub struct Ranked {
    pub index: usize,
    /// Candidates (itself included) that passed exactly the same tests.
    pub cluster: usize,
    pub passed: usize,
    pub crashes: usize,
    /// Others that produced the same value on every valid unit.
    pub agree: usize,
    pub score: f64,
}

/// Rank candidates by their probe runs, best first. A program that failed to load or
/// crashed ranks below every program that did not; among the rest the score is
/// `cluster × passed` (the CodeT dual agreement), ties broken by output agreement and then
/// by the earlier candidate (the greedy one comes first).
pub fn select(runs: &[ProbeRun]) -> Vec<Ranked> {
    let n = runs.len();
    let pass_set = |r: &ProbeRun| -> Vec<bool> { r.results.iter().map(|o| o.status == Status::Pass).collect() };
    let values = |r: &ProbeRun| -> Vec<String> { r.results.iter().map(|o| if o.status == Status::Invalid { String::new() } else { format!("{:?}|{}", o.status == Status::Pass, o.value) }).collect() };
    let mut ranked: Vec<Ranked> = (0..n)
        .map(|i| {
            let r = &runs[i];
            let mine = pass_set(r);
            let cluster = (0..n).filter(|&j| runs[j].loaded() && pass_set(&runs[j]) == mine).count();
            let agree = (0..n).filter(|&j| j != i && runs[j].loaded() && values(&runs[j]) == values(r)).count();
            let passed = r.passed();
            let crashes = if r.loaded() { r.crashes() } else { usize::MAX };
            let score = if r.loaded() { (cluster * passed) as f64 } else { -1.0 };
            Ranked { index: i, cluster, passed, crashes, agree, score }
        })
        .collect();
    ranked.sort_by(|a, b| {
        let a_firm = (a.crashes > 0) as u8;
        let b_firm = (b.crashes > 0) as u8;
        a_firm
            .cmp(&b_firm)
            .then(b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal))
            .then(b.agree.cmp(&a.agree))
            .then(a.crashes.cmp(&b.crashes))
            .then(a.index.cmp(&b.index))
    });
    ranked
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(statuses: &[(Status, &str)]) -> ProbeRun {
        ProbeRun { load: None, results: statuses.iter().map(|(s, v)| Outcome { status: *s, value: v.to_string(), detail: String::new() }).collect() }
    }

    #[test]
    fn replies_become_runnable_statements() {
        let reply = "Here are tests:\n```python\nfrom solution import parse\nimport pytest\n\ndef parse(s):\n    return 1\n\nassert parse('1h') == 3600\nc = Cache(2)\nc.put(1, 1)\nassert c.get(1) == 1\nwith pytest.raises(ValueError):\n    parse('')\n```";
        let code = parse_reply(reply);
        assert!(!code.contains("from solution") && !code.contains("import pytest"), "{code}");
        assert!(!code.contains("return 1"), "a definition by the test writer must not run: {code}");
        assert!(code.contains("assert parse('1h') == 3600\nc = Cache(2)\nc.put(1, 1)\nassert c.get(1) == 1\nwith pytest.raises(ValueError):\n    parse('')"), "{code}");
        let many = format!("```python\n{}```", (0..30).map(|i| format!("assert f({i}) == {i}\n")).collect::<String>());
        assert_eq!(parse_reply(&many).lines().filter(|l| l.starts_with("assert")).count(), MAX_UNITS);
    }

    #[test]
    fn the_writer_sees_the_request_and_the_names() {
        let (system, user) = writer_prompt("Write `wrap(text, width)`.", &["wrap".to_string()]);
        assert!(system.contains("never write the solution"));
        assert!(user.contains("<request>\nWrite `wrap(text, width)`.\n</request>") && user.contains("tests for `wrap`"));
    }

    #[test]
    fn crashes_rank_last_and_agreement_wins() {
        use Status::*;
        // Three programs agree on everything; one crashes; one disagrees on two values.
        let good = run(&[(Pass, "1"), (Pass, "2"), (Mismatch, "5"), (Pass, "4")]);
        let crash = run(&[(Pass, "1"), (Crash, "raised IndexError"), (Pass, "3"), (Pass, "4")]);
        let odd = run(&[(Pass, "1"), (Mismatch, "9"), (Pass, "3"), (Mismatch, "0")]);
        let ranked = select(&[odd.clone(), crash, good.clone(), good.clone(), good]);
        assert_eq!(ranked[0].index, 2, "{ranked:?}");
        assert_eq!(ranked[0].cluster, 3);
        assert_eq!(ranked[0].agree, 2);
        assert_eq!(ranked.last().unwrap().index, 1, "the crashing program ranks last: {ranked:?}");
        // A program that does not load is never chosen over one that does.
        let broken = ProbeRun { load: Some("SyntaxError: invalid syntax".into()), results: vec![] };
        let ranked = select(&[broken, odd]);
        assert_eq!(ranked[0].index, 1);
    }

    #[tokio::test]
    async fn probes_run_in_the_sandbox_unit_by_unit() {
        use crate::assay::code::CodeRunner;
        use crate::sandbox::Sandbox;
        let runner = CodeRunner::new(Sandbox::detect(&[]));
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        let probes = parse_reply(
            "```python\nassert seconds('1h30m') == 5400\nassert seconds('45s') == 45\nassert raises(ValueError, seconds, '')\nwith pytest.raises(ValueError):\n    seconds('5x')\nassert seconds('2m') == undefined_helper(120)\nc = Counter()\nc.add('a')\nc.add('a')\nassert c.count('a') == 2\n```",
        );
        let right = "import re\ndef seconds(s):\n    m = re.fullmatch(r'(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?', s)\n    if not s or not m:\n        raise ValueError(s)\n    h, mi, se = (int(g or 0) for g in m.groups())\n    return h * 3600 + mi * 60 + se\nclass Counter:\n    def __init__(self):\n        self.d = {}\n    def add(self, k):\n        self.d[k] = self.d.get(k, 0) + 1\n    def count(self, k):\n        return self.d.get(k, 0)\n";
        // Forgot the import: every call crashes with NameError.
        let no_import = right.replacen("import re\n", "", 1);
        // Accepts the empty string: a soft disagreement, not a crash.
        let lenient = right.replace("if not s or not m:", "if not m:");
        let ok = runner.python_probes(right, &probes).await.unwrap();
        assert!(ok.loaded(), "{ok:?}");
        let statuses: Vec<Status> = ok.results.iter().map(|o| o.status).collect();
        assert_eq!(statuses, [Status::Pass, Status::Pass, Status::Pass, Status::Pass, Status::Invalid, Status::Pass], "{ok:?}");
        assert_eq!(ok.results[0].value, "5400");
        let crash = runner.python_probes(&no_import, &probes).await.unwrap();
        assert!(crash.crashes() >= 3, "{crash:?}");
        assert!(crash.first_crash().unwrap().detail.contains("NameError"), "{crash:?}");
        let soft = runner.python_probes(&lenient, &probes).await.unwrap();
        assert_eq!((soft.crashes(), soft.disagreements(), soft.passed()), (0, 1, 4), "{soft:?}");
        // The vote prefers the right program over both broken ones.
        let ranked = select(&[crash, soft, ok]);
        assert_eq!(ranked[0].index, 2, "{ranked:?}");
        // A program that never loads.
        let broken = runner.python_probes("def seconds(:\n", &probes).await.unwrap();
        assert!(!broken.loaded() && broken.load.as_deref().unwrap_or("").contains("SyntaxError"), "{broken:?}");
        // A hang is a timeout, and the run still finishes.
        let hang = runner.python_probes("def seconds(s):\n    while True:\n        pass\nclass Counter: pass\n", "assert seconds('1h') == 3600\n").await.unwrap();
        assert_eq!(hang.results.first().map(|o| o.status), Some(Status::Timeout), "{hang:?}");
    }

    #[test]
    fn counts_split_firm_and_soft_failures() {
        use Status::*;
        let r = run(&[(Pass, "1"), (Mismatch, "2"), (Raised, "raised ValueError"), (Crash, "raised NameError"), (Timeout, "timeout"), (Invalid, "")]);
        assert_eq!((r.passed(), r.disagreements(), r.crashes(), r.valid()), (1, 2, 2, 5));
        assert_eq!(r.first_crash().map(|o| o.value.as_str()), Some("raised NameError"));
    }
}
