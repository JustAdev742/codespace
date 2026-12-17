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
//!
//! Some probes are more than a guess. When a test restates an example the request itself
//! gives, its input and its result quoted there, right after one another and in one clause
//! with no "but" or "instead" in it, it is **grounded**: nobody had to predict the result, so
//! a program that returns something else is wrong whoever wrote the test. When only the input
//! is quoted, in a clause that says nothing about errors, the input is a valid example and an
//! error on it is firm too. In a bug report the original code is run as well: a grounded test
//! counts only if the original fails it (it reproduces the report), and an error on a quoted
//! input counts only if the original also failed there (the reported failure recurs).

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
    /// The test restates an example the request gives, input and result: a different result
    /// is firm evidence.
    #[serde(default)]
    pub grounded: bool,
    /// The test's input is quoted in the request as a valid example: an error on it is firm.
    #[serde(default)]
    pub input_grounded: bool,
}

impl Outcome {
    /// Is this a failure whatever the test's author may have got wrong?
    pub fn is_firm(&self) -> bool {
        match self.status {
            Status::Crash | Status::Timeout => true,
            Status::Mismatch => self.grounded,
            Status::Raised => self.grounded || self.input_grounded,
            Status::Pass | Status::Invalid => false,
        }
    }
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
    /// Crashes and hangs: bugs whatever the specification says.
    pub fn crashes(&self) -> usize {
        self.count(&[Status::Crash, Status::Timeout])
    }
    /// Firm failures: crashes, hangs, results that contradict an example the request states,
    /// and errors on inputs it gives as valid.
    pub fn firm_failures(&self) -> usize {
        self.results.iter().filter(|o| o.is_firm()).count()
    }
    /// Soft failures: disagreements with the probe's author, who may be wrong.
    pub fn disagreements(&self) -> usize {
        self.results.iter().filter(|o| matches!(o.status, Status::Mismatch | Status::Raised) && !o.is_firm()).count()
    }
    /// Units that were valid tests.
    pub fn valid(&self) -> usize {
        self.results.len() - self.count(&[Status::Invalid])
    }
    pub fn loaded(&self) -> bool {
        self.load.is_none()
    }
    /// The first crash or hang.
    pub fn first_crash(&self) -> Option<&Outcome> {
        self.results.iter().find(|o| matches!(o.status, Status::Crash | Status::Timeout))
    }
    /// The first firm failure, for feedback.
    pub fn first_firm(&self) -> Option<&Outcome> {
        self.results.iter().find(|o| o.is_firm())
    }
}

/// The Python that runs probe statements against `solution.py`, one unit at a time, and
/// prints the outcomes as JSON after `mark`. Probes arrive as a data file.
pub fn harness(mark: &str) -> String {
    HARNESS.replace("@@MARK@@", mark)
}

const HARNESS: &str = r#"import ast, json, math, os, re, signal, sys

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

_FENCE = re.compile(r"(?s)```[A-Za-z0-9_+-]*[ \t]*\n.*?```")
_SPAN = re.compile(r"`([^`\n]{1,300})`")
_NUM = re.compile(r"(?<![\w.])-?\d+(?:\.\d+)?(?![\w])")
_QUOTED = re.compile(r'"([^"\n`]{0,200})"')
_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"]
_WORDNUM = re.compile(r"(?i)\b(" + "|".join(_WORDS) + r")\b")
_ABBR = re.compile(r"(?i)(?:^|[^a-z0-9])(?:e\.g|i\.e|etc|vs|cf|approx)$")
_ERRWORDS = re.compile(r"(?i)\b(?:rais(?:e|es|ed|ing)|throw(?:s|n|ing)?|threw|errors?|exceptions?|invalid|reject(?:s|ed|ing)?|fail(?:s|ed|ing|ures?)?|crash(?:es|ed|ing)?|illegal|not allowed|must not|cannot|can't)\b|\b[A-Z][A-Za-z]*(?:Error|Exception)\b")
# Wording that puts a wrong value next to a right one ("returns X but should return Y").
_CONTRAST = re.compile(r"(?i)\b(?:not|never|instead|but|wrong|wrongly|incorrect(?:ly)?|rather|bug|buggy|broken|should have|whereas|although|however|unlike)\b|n't\b")


def prose_of(request):
    return _FENCE.sub(" ", request)


def sentences(prose):
    out, start, code = [], 0, False
    n = len(prose)
    for i, c in enumerate(prose):
        end = False
        if c == "`":
            code = not code
        elif c == "\n":
            code = False
            end = True
        elif not code and (c == ";" or (c == ":" and (i + 1 == n or prose[i + 1].isspace()))):
            end = True
        elif not code and c in ".?!" and (i + 1 == n or prose[i + 1].isspace()) and not _ABBR.search(prose[start:i]):
            end = True
        if end:
            out.append((start, i + 1))
            start = i + 1
    if start < n:
        out.append((start, n))
    return out


def kind(v):
    if isinstance(v, bool) or v is None:
        return "flag"
    if isinstance(v, (int, float)):
        return "num"
    return type(v).__name__


def same(a, b):
    if kind(a) != kind(b):
        return False
    if kind(a) == "num":
        return a == b or (isinstance(a, float) or isinstance(b, float)) and math.isclose(a, b, rel_tol=1e-12, abs_tol=1e-12)
    return repr(a) == repr(b)


def _node_literals(node):
    try:
        return [(node.col_offset, ast.literal_eval(node))]
    except Exception:
        pass
    found = []
    if isinstance(node, ast.Call):
        for a in list(node.args) + [k.value for k in node.keywords]:
            found += _node_literals(a)
    elif isinstance(node, ast.Compare):
        for part in [node.left] + list(node.comparators):
            found += _node_literals(part)
    return found


def literals(prose):
    lits, spans = [], []
    for m in _SPAN.finditer(prose):
        spans.append((m.start(), m.end()))
        src = m.group(1)
        lead = len(src) - len(src.lstrip())
        try:
            node = ast.parse(src.strip(), mode="eval").body
        except SyntaxError:
            continue
        for off, v in _node_literals(node):
            lits.append((m.start() + 1 + lead + off, v))
    inside = lambda p: any(a <= p < b for a, b in spans)
    quoted = []
    for m in _QUOTED.finditer(prose):
        if not inside(m.start()):
            quoted.append((m.start(), m.end()))
            lits.append((m.start(), m.group(1)))
    for m in _NUM.finditer(prose):
        if inside(m.start()) or any(a <= m.start() < b for a, b in quoted):
            continue
        t = m.group(0)
        lits.append((m.start(), float(t) if "." in t else int(t)))
    for m in _WORDNUM.finditer(prose):
        if not inside(m.start()) and not any(a <= m.start() < b for a, b in quoted):
            lits.append((m.start(), _WORDS.index(m.group(1).lower())))
    lits.sort(key=lambda x: x[0])
    return lits


def distinctive(v):
    if kind(v) == "flag":
        return False
    if isinstance(v, int):
        return not -12 <= v <= 12
    if isinstance(v, float):
        return True
    try:
        return len(v) > 0
    except Exception:
        return False


def _expected_forms(node):
    try:
        whole = ast.literal_eval(node)
    except Exception:
        return []
    if kind(whole) == "flag":
        return []
    forms = [[whole]]
    if isinstance(node, ast.Tuple) and len(node.elts) > 1:
        parts = [ast.literal_eval(e) for e in node.elts]
        if all(kind(p) != "flag" for p in parts):
            forms.append(parts)
    return forms


class Grounding:
    def __init__(self, request):
        self.prose = prose_of(request or "")
        self.sents = sentences(self.prose)
        self.lits = literals(self.prose)

    def check(self, test):
        """(grounded, input_grounded) for an `assert call(...) == expected` node."""
        if not (isinstance(test, ast.Compare) and len(test.ops) == 1 and isinstance(test.ops[0], ast.Eq)):
            return False, False
        call = test.left
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Name)):
            return False, False
        args = []
        for a in list(call.args) + [k.value for k in call.keywords]:
            try:
                args.append(ast.literal_eval(a))
            except Exception:
                return False, False
        # Every argument must be stated in the same clause (True, False and None excepted).
        anchors = [v for v in args if kind(v) != "flag"]
        forms = _expected_forms(test.comparators[0])
        # Small numbers and empty values are everywhere: something stated must be distinctive.
        if not anchors or not (any(distinctive(v) for v in args) or any(distinctive(x) for f in forms for x in f)):
            return False, False
        grounded = input_grounded = False
        for s0, s1 in self.sents:
            text = self.prose[s0:s1]
            if _CONTRAST.search(text):
                continue
            here = [(p, v) for p, v in self.lits if s0 <= p < s1]
            if not all(any(same(a, v) for p, v in here) for a in anchors):
                continue
            if not _ERRWORDS.search(text) and any(distinctive(v) for v in args):
                input_grounded = True
            for parts in forms:
                if self._ordered(here, anchors, parts):
                    grounded = True
        return grounded, input_grounded

    @staticmethod
    def _ordered(here, anchors, parts):
        """Is there a statement of `parts` right after every argument, in order?"""
        groups = {}
        for a in anchors:
            groups.setdefault(kind(a), []).append(a)
        first = parts[0]
        for q, v in here:
            if not same(first, v):
                continue
            before = [(p, x) for p, x in here if p < q]
            # The arguments of each kind are the last values of that kind before the result,
            # in the order of the call: an example is not stitched together from two others.
            m, ok = -1, True
            for k, want in groups.items():
                seen = [(p, x) for p, x in before if kind(x) == k]
                if len(seen) < len(want) or not all(same(a, x) for a, (p, x) in zip(want, seen[-len(want):])):
                    ok = False
                    break
                m = max(m, seen[-len(want)][0], seen[-1][0])
            if not ok or any(m < p < q and kind(x) == kind(first) for p, x in here):
                continue
            # Further parts of a returned tuple follow, each the next value of its kind.
            prev = q
            for want in parts[1:]:
                nxt = next(((p, x) for p, x in here if p > prev and kind(x) == kind(want)), None)
                if nxt is None or not same(want, nxt[1]):
                    ok = False
                    break
                prev = nxt[0]
            if ok:
                return True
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

# The request, to tell which tests restate its own examples, and for a bug report the
# original code, to tell which of those reproduce what was reported.
_grounding = None
_original = None
if os.path.exists("request.txt"):
    try:
        _grounding = Grounding(open("request.txt", encoding="utf-8").read())
    except Exception:
        _grounding = None
if _grounding is not None and os.path.exists("original.py"):
    _original = {"raises": raises, "pytest": pytest, "__name__": "original"}
    try:
        signal.alarm(10)
        exec(compile(open("original.py", encoding="utf-8").read(), "original.py", "exec"), _original)
    except BaseException:
        _original = None
    finally:
        signal.alarm(0)

def _on_original(test):
    try:
        expected = eval(compile(ast.Expression(test.comparators[0]), "<probe>", "eval"), _original)
    except BaseException:
        return "invalid"
    try:
        signal.alarm(3)
        actual = eval(compile(ast.Expression(test.left), "<probe>", "eval"), _original)
    except _Timeout:
        return "timeout"
    except BaseException as e:
        return "crash" if type(e).__name__ in STRUCTURAL else "raised"
    finally:
        signal.alarm(0)
    return "pass" if _same(actual, expected) else "mismatch"

def _ground(node, rec):
    if _grounding is None or rec["status"] == "invalid":
        return
    try:
        g, ig = _grounding.check(node.test)
    except Exception:
        return
    if (g or ig) and _original is not None:
        before = _on_original(node.test)
        if before == "pass":
            g = False
        if before not in ("raised", "crash", "timeout"):
            ig = False
    rec["grounded"], rec["input_grounded"] = g, ig
    if g and rec["status"] == "mismatch":
        rec["detail"] = rec["detail"].replace(", the test expected ", ", but the request says ")
    elif (g or ig) and rec["status"] == "raised":
        rec["detail"] += " (the request gives this input as a valid example)"

if out["load"] is None:
    try:
        tree = ast.parse(open("probes.py", encoding="utf-8").read())
    except SyntaxError as e:
        tree = None
        out["probe_error"] = "the tests do not parse: " + str(e)[:200]
    for node in (tree.body if tree else []):
        if isinstance(node, (ast.Assert, ast.With)) or (isinstance(node, ast.FunctionDef) and node.name.startswith("test")):
            rec = _run_unit(node)
            if isinstance(node, ast.Assert):
                _ground(node, rec)
            out["results"].append(rec)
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
    /// Firm failures (crashes, hangs, contradicted examples); `usize::MAX` when it did not load.
    pub crashes: usize,
    /// Others that produced the same value on every valid unit.
    pub agree: usize,
    pub score: f64,
}

/// Rank candidates by their probe runs, best first. A program that failed to load or has a
/// firm failure ranks below every program that has none; among the rest the score is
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
            let crashes = if r.loaded() { r.firm_failures() } else { usize::MAX };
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
        ProbeRun { load: None, results: statuses.iter().map(|(s, v)| Outcome { status: *s, value: v.to_string(), detail: String::new(), grounded: false, input_grounded: false }).collect() }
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
        let ok = runner.python_probes(right, &probes, Default::default()).await.unwrap();
        assert!(ok.loaded(), "{ok:?}");
        let statuses: Vec<Status> = ok.results.iter().map(|o| o.status).collect();
        assert_eq!(statuses, [Status::Pass, Status::Pass, Status::Pass, Status::Pass, Status::Invalid, Status::Pass], "{ok:?}");
        assert_eq!(ok.results[0].value, "5400");
        let crash = runner.python_probes(&no_import, &probes, Default::default()).await.unwrap();
        assert!(crash.crashes() >= 3, "{crash:?}");
        assert!(crash.first_crash().unwrap().detail.contains("NameError"), "{crash:?}");
        let soft = runner.python_probes(&lenient, &probes, Default::default()).await.unwrap();
        assert_eq!((soft.crashes(), soft.disagreements(), soft.passed()), (0, 1, 4), "{soft:?}");
        // The vote prefers the right program over both broken ones.
        let ranked = select(&[crash, soft, ok]);
        assert_eq!(ranked[0].index, 2, "{ranked:?}");
        // A program that never loads.
        let broken = runner.python_probes("def seconds(:\n", &probes, Default::default()).await.unwrap();
        assert!(!broken.loaded() && broken.load.as_deref().unwrap_or("").contains("SyntaxError"), "{broken:?}");
        // A hang is a timeout, and the run still finishes.
        let hang = runner.python_probes("def seconds(s):\n    while True:\n        pass\nclass Counter: pass\n", "assert seconds('1h') == 3600\n", Default::default()).await.unwrap();
        assert_eq!(hang.results.first().map(|o| o.status), Some(Status::Timeout), "{hang:?}");
    }

    #[tokio::test]
    async fn tests_that_restate_the_requests_examples_are_firm() {
        use crate::assay::code::{CodeRunner, ProbeContext};
        use crate::sandbox::Sandbox;
        let runner = CodeRunner::new(Sandbox::detect(&[]));
        if let Some(why) = runner.python_unavailable() {
            eprintln!("SKIPPED: {why}");
            return;
        }
        let request = "Write `parse_size(text)` that converts a size to bytes. Units are KB (1000) and KiB (1024). For example `\"0.3 KB\"` is 300 and `\"1.5KiB\"` is 1536. Raise ValueError for an unknown unit.";
        let context = ProbeContext { request, original: None };
        // Restated examples (grounded), a guessed case (not grounded), a cross-wired example.
        let probes = "assert parse_size(\"0.3 KB\") == 300\nassert parse_size(\"1.5KiB\") == 1536\nassert parse_size(\"2 KB\") == 2000\nassert parse_size(\"0.3 KB\") == 1536\n";
        // Treats KB as 1024 bytes.
        let binary = "def parse_size(text):\n    t = text.strip().upper()\n    for unit in ('KIB', 'KB'):\n        if t.endswith(unit):\n            return float(t[:-len(unit)]) * 1024\n    raise ValueError(text)\n";
        let run = runner.python_probes(binary, probes, context).await.unwrap();
        let flags: Vec<(Status, bool)> = run.results.iter().map(|o| (o.status, o.grounded)).collect();
        assert_eq!(flags, [(Status::Mismatch, true), (Status::Pass, true), (Status::Mismatch, false), (Status::Mismatch, false)], "{run:?}");
        // Contradicting a stated example is firm; the guessed and cross-wired tests stay soft.
        assert_eq!((run.firm_failures(), run.disagreements()), (1, 2), "{run:?}");
        assert!(run.first_firm().unwrap().detail.contains("returned 307.2, but the request says 300"), "{run:?}");
        // Without the request nothing is grounded and the same failure stays soft.
        let blind = runner.python_probes(binary, probes, ProbeContext::default()).await.unwrap();
        assert_eq!((blind.firm_failures(), blind.disagreements()), (0, 3), "{blind:?}");
        // An error on an input the request gives as a valid example is firm.
        let picky = "def parse_size(text):\n    if ' ' in text:\n        raise ValueError(text)\n    return 1536\n";
        let run = runner.python_probes(picky, "assert parse_size(\"0.3 KB\") == 307\n", context).await.unwrap();
        assert_eq!((run.results[0].status, run.results[0].input_grounded, run.firm_failures()), (Status::Raised, true, 1), "{run:?}");
        // In a bug report a stated example counts only if the original code fails it.
        let report = "`group_runs(nums)` should turn a sorted list into runs; for example, `[1, 2, 3, 7, 8, 10]` should give `[(1, 3), (7, 8), (10, 10)]`. The last run is always missing.\n```python\ndef group_runs(nums):\n    runs = []\n    start = prev = nums[0]\n    for n in nums[1:]:\n        if n == prev + 1:\n            prev = n\n        else:\n            runs.append((start, prev))\n            start = prev = n\n    return runs\n```";
        let original = crate::assay::code::request_code(report);
        let context = ProbeContext { request: report, original: original.as_deref() };
        let probes = "assert group_runs([1, 2, 3, 7, 8, 10]) == [(1, 3), (7, 8), (10, 10)]\n";
        let unfixed = original.clone().unwrap();
        let run = runner.python_probes(&unfixed, probes, context).await.unwrap();
        assert_eq!((run.results[0].status, run.results[0].grounded), (Status::Mismatch, true), "{run:?}");
        let fixed = unfixed.replace("    return runs\n", "    runs.append((start, prev))\n    return runs\n");
        assert_eq!(runner.python_probes(&fixed, probes, context).await.unwrap().passed(), 1);
        // A restated value the original already produces is no evidence about the fix.
        let anchor = "assert group_runs([1, 2, 3, 7, 8, 10]) == [(1, 3), (7, 8)]\n";
        let run = runner.python_probes(&fixed, anchor, context).await.unwrap();
        assert!(!run.results[0].grounded && run.firm_failures() == 0, "{run:?}");
    }

    #[test]
    fn counts_split_firm_and_soft_failures() {
        use Status::*;
        let r = run(&[(Pass, "1"), (Mismatch, "2"), (Raised, "raised ValueError"), (Crash, "raised NameError"), (Timeout, "timeout"), (Invalid, "")]);
        assert_eq!((r.passed(), r.disagreements(), r.crashes(), r.valid()), (1, 2, 2, 5));
        assert_eq!(r.first_crash().map(|o| o.value.as_str()), Some("raised NameError"));
    }
}
