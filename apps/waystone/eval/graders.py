"""Declarative graders for the Trail eval.

Every task in tasks/trail.json carries a `grader` object. The graders are pure
functions of (response, grader spec) so the same specs can be re-implemented in
the Rust core for on-device calibration (all types except `python_tests`).
"""
from __future__ import annotations

import ast
import json
import operator
import os
import re
import resource
import shutil
import subprocess
import sys
import tempfile

NUM_RE = re.compile(r"[-+]?\d[\d,]*(?:\.\d+)?|[-+]?\.\d+")
ANSWER_RE = re.compile(r"(?im)^[\s>*_`#-]*(?:final\s+)?answer\s*[:=]\s*(.+?)\s*$")


def strip_md(s: str) -> str:
    return re.sub(r"[*_`]", "", s).strip()


def final_answer(text: str) -> str:
    """Text after the last `Answer:` marker, else the last non-empty line."""
    matches = ANSWER_RE.findall(text or "")
    if matches:
        return strip_md(matches[-1])
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    return strip_md(lines[-1]) if lines else ""


def parse_number(s: str):
    m = NUM_RE.search(s.replace("−", "-"))
    if not m:
        return None
    try:
        return float(m.group(0).replace(",", ""))
    except ValueError:
        return None


def norm(s: str) -> str:
    s = s.lower().strip()
    s = re.sub(r"[\s]+", " ", s)
    return s.strip(" .!\"'")


def words(s: str):
    return re.findall(r"[A-Za-z0-9'’-]+", s)


# Dotted abbreviations ("U.S.", "e.g.") and titles ("Dr.") end no sentence: their dots are masked
# before splitting. Words that often do end one ("No.", "etc.") are deliberately not in the list.
ABBREV_RE = re.compile(r"\b(?:[A-Za-z]\.){2,}|\b(?:Mr|Mrs|Ms|Dr)\.(?=\s)")


def sentences(s: str):
    masked = ABBREV_RE.sub(lambda m: m.group(0).replace(".", "\u2024"), s.strip())
    parts = re.split(r"(?<=[.!?])\s+", masked)
    return [p.replace("\u2024", ".") for p in parts if p.strip()]


def extract_json(text: str):
    """First parsable JSON object or array in the text (handles code fences)."""
    if text is None:
        return None
    fenced = re.findall(r"```(?:json)?\s*(.*?)```", text, flags=re.S)
    candidates = fenced + [text]
    for cand in candidates:
        for opener, closer in (("{", "}"), ("[", "]")):
            start = cand.find(opener)
            while start != -1:
                depth, in_str, esc = 0, False, False
                for i in range(start, len(cand)):
                    ch = cand[i]
                    if in_str:
                        if esc:
                            esc = False
                        elif ch == "\\":
                            esc = True
                        elif ch == '"':
                            in_str = False
                        continue
                    if ch == '"':
                        in_str = True
                    elif ch == opener:
                        depth += 1
                    elif ch == closer:
                        depth -= 1
                        if depth == 0:
                            try:
                                return json.loads(cand[start : i + 1])
                            except json.JSONDecodeError:
                                break
                start = cand.find(opener, start + 1)
    return None


def extract_code(text: str, lang: str = "python") -> str:
    blocks = re.findall(r"```([A-Za-z0-9_+-]*)[ \t]*\n(.*?)```", text or "", flags=re.S)
    if blocks:
        preferred = [b for (l, b) in blocks if l.lower() in (lang, "py", "python3")]
        pool = preferred or [b for (_, b) in blocks]
        return max(pool, key=len)
    return text or ""


# ---------- safe arithmetic (for calculator tool-call grading) ----------
_OPS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.Div: operator.truediv, ast.Pow: operator.pow, ast.Mod: operator.mod,
    ast.USub: operator.neg, ast.UAdd: operator.pos, ast.FloorDiv: operator.floordiv,
}


def safe_eval(expr: str) -> float:
    """Evaluate plain arithmetic. `18.5% of 2340` and `2^3` are accepted spellings."""
    expr = expr.replace(",", "").replace("^", "**")
    expr = re.sub(r"\bof\b", "*", expr)
    expr = re.sub(r"(\d+(?:\.\d+)?)\s*%(?!\s*\d)", r"(\1/100)", expr)  # trailing percent, not modulo

    def ev(node):
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](ev(node.left), ev(node.right))
        if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](ev(node.operand))
        raise ValueError("unsupported expression")

    return float(ev(ast.parse(expr, mode="eval")))


# ---------- constraint primitives (instruction following) ----------
def check_constraint(text: str, c: dict) -> tuple[bool, str]:
    t = c["type"]
    body = text.strip()
    lines = [ln for ln in body.splitlines() if ln.strip()]
    if t == "max_words":
        n = len(words(body)); return n <= c["n"], f"words={n}"
    if t == "min_words":
        n = len(words(body)); return n >= c["n"], f"words={n}"
    if t == "exact_words":
        n = len(words(body)); return n == c["n"], f"words={n}"
    if t == "exact_lines":
        return len(lines) == c["n"], f"lines={len(lines)}"
    if t == "line_word_counts":
        got = [len(words(ln)) for ln in lines]
        return got == c["counts"], f"counts={got}"
    if t == "each_line_startswith":
        return all(ln.startswith(c["prefix"]) for ln in lines), "prefix"
    if t == "each_line_max_words":
        got = [len(words(ln)) for ln in lines]
        return all(g <= c["n"] for g in got), f"counts={got}"
    if t == "starts_with_any":
        return any(body.startswith(p) for p in c["options"]), "start"
    if t == "ends_with":
        return body.endswith(c["suffix"]), "end"
    if t == "contains":
        return c["text"].lower() in body.lower(), "contains"
    if t == "not_contains":
        return c["text"].lower() not in body.lower(), "not_contains"
    if t == "no_chars":
        return not any(ch in body for ch in c["chars"]), "no_chars"
    if t == "sentence_count":
        n = len(sentences(body)); return n == c["n"], f"sentences={n}"
    if t == "equals":
        return norm_ws(body) == norm_ws(c["text"]), "equals"
    if t == "equals_ci":
        return norm_ws(body).lower() == norm_ws(c["text"]).lower(), "equals_ci"
    if t == "lines_equal":
        got = [ln.strip() for ln in lines]
        return got == c["lines"], f"got={got[:20]}"
    if t == "json_valid":
        return extract_json(body) is not None, "json"
    if t == "md_table":
        rows = [ln.strip() for ln in lines if ln.strip().startswith("|")]
        if len(rows) < 2:
            return False, "no table"
        def cells(r):
            return [x.strip() for x in r.strip().strip("|").split("|")]
        header = cells(rows[0])
        data = [cells(r) for r in rows[1:] if not re.fullmatch(r"[\s|:-]+", r)]
        ok = len(header) == c["cols"] and len(data) == c["rows"] and all(len(d) == c["cols"] for d in data)
        if ok and c.get("header"):
            ok = [h.lower() for h in header] == [h.lower() for h in c["header"]]
        if ok and c.get("sorted_by_col") is not None:
            col = [d[c["sorted_by_col"]].lower() for d in data]
            ok = col == sorted(col)
        return ok, f"cols={len(header)} rows={len(data)}"
    raise ValueError(f"unknown constraint {t}")


def norm_ws(s: str) -> str:
    return re.sub(r"\s+", " ", s.strip())


# ---------- python test execution ----------
def _limits(cpu_s: int = 20):
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_s, cpu_s))
    resource.setrlimit(resource.RLIMIT_AS, (1 << 30, 1 << 30))
    resource.setrlimit(resource.RLIMIT_FSIZE, (16 << 20, 16 << 20))
    resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))
    os.setsid()


_ISOLATION = None


def _works(cmd: list[str]) -> bool:
    try:
        return subprocess.run(cmd, capture_output=True, timeout=10).returncode == 0
    except Exception:
        return False


def isolation() -> str:
    """How candidate code is cut off from the network on this machine.

    "bwrap": bubblewrap, no network and a read-only filesystem apart from the throwaway
    folder. "userns" / "netns": a private network namespace through `unshare` (without or
    with privileges). "none": nothing is available.
    """
    global _ISOLATION
    if _ISOLATION is None:
        _ISOLATION = "none"
        if os.environ.get("TRAIL_NO_UNSHARE") == "1":
            return _ISOLATION
        if shutil.which("bwrap") and _works(["bwrap", "--unshare-all", "--die-with-parent", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--", "true"]):
            _ISOLATION = "bwrap"
        elif shutil.which("unshare") and _works(["unshare", "-rn", "--", "true"]):
            _ISOLATION = "userns"
        elif shutil.which("unshare") and _works(["unshare", "-n", "--", "true"]):
            _ISOLATION = "netns"
    return _ISOLATION


class NoSandbox(RuntimeError):
    pass


class SandboxError(RuntimeError):
    """The sandbox could not start the test run. Never a verdict on the code."""


def run_python_tests(code: str, tests: str, timeout: float = 25.0, cpu_s: int = 20) -> tuple[bool, str]:
    """Run candidate code + tests in a throwaway directory with no network.

    The harness executes untrusted model output, so it refuses to run it at all when the
    machine offers no way to cut the code off from the network. Set
    TRAIL_ALLOW_UNSANDBOXED=1 to run it anyway on a machine you are prepared to lose.
    """
    how = isolation()
    if how == "none" and os.environ.get("TRAIL_ALLOW_UNSANDBOXED") != "1":
        raise NoSandbox("No sandbox is available (install bubblewrap, or allow unprivileged user namespaces), "
                        "so model-written code was not run. Set TRAIL_ALLOW_UNSANDBOXED=1 to run it unconfined.")
    d = tempfile.mkdtemp(prefix="trail-")
    try:
        with open(os.path.join(d, "solution.py"), "w") as f:
            f.write(code)
        with open(os.path.join(d, "test_solution.py"), "w") as f:
            f.write("from solution import *\n" + tests + "\nprint('TRAIL_OK')\n")
        # -E/-s: ignore PYTHON* variables and user site-packages; the script
        # directory (the throwaway dir) stays importable so `solution` resolves.
        # The real interpreter, not a venv's link to it: the sandbox mounts an empty /tmp,
        # so a venv kept under /tmp would vanish inside it.
        cmd = [os.path.realpath(sys.executable), "-E", "-s", "-B", "test_solution.py"]
        if how == "bwrap":
            cmd = ["bwrap", "--die-with-parent", "--new-session", "--unshare-all", "--ro-bind", "/", "/", "--dev", "/dev",
                   "--proc", "/proc", "--tmpfs", "/tmp", "--bind", d, d, "--chdir", d, "--"] + cmd
        elif how == "userns":
            cmd = ["unshare", "-rn", "--"] + cmd
        elif how == "netns":
            cmd = ["unshare", "-n", "--"] + cmd
        try:
            p = subprocess.run(cmd, cwd=d, capture_output=True, text=True, timeout=timeout,
                               preexec_fn=lambda: _limits(cpu_s),
                               env={"PATH": "/usr/bin:/bin", "HOME": d, "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"})
        except subprocess.TimeoutExpired:
            return False, "timeout"
        if how == "bwrap" and p.returncode != 0 and (p.stderr or "").startswith("bwrap: "):
            # The sandbox itself failed to start: that is the harness's fault, not the model's,
            # so it must not be scored as a wrong answer.
            raise SandboxError(p.stderr.strip()[:300])
        ok = p.returncode == 0 and "TRAIL_OK" in p.stdout
        tail = (p.stderr or p.stdout).strip().splitlines()[-3:]
        return ok, " | ".join(tail)[:300]
    finally:
        shutil.rmtree(d, ignore_errors=True)


# Top-level statements kept from a reply's code before it is graded against EvalPlus tests.
_KEEP = (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Assign, ast.AnnAssign)
_UNSAFE_CALLS = {"input", "print", "open", "exit", "quit"}


def sanitize_definitions(code: str) -> str:
    """The definitions in a reply's code, without its demonstration: imports, functions,
    classes and assignments are kept; top-level calls, prints, loops, asserts and
    `if __name__ == "__main__":` blocks are dropped, as EvalPlus's sanitizer does, so that
    example code that reads input or prints cannot fail a correct function. Code that does
    not parse is returned unchanged and fails on its own."""
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return code
    body = []
    for node in tree.body:
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            calls = {c.func.id for c in ast.walk(node) if isinstance(c, ast.Call) and isinstance(c.func, ast.Name)}
            if calls & _UNSAFE_CALLS:
                continue
        if isinstance(node, _KEEP):
            body.append(node)
        elif (isinstance(node, ast.Expr) and isinstance(node.value, ast.Call)
              and ast.unparse(node.value.func) == "sys.setrecursionlimit"):
            body.append(node)
    return ast.unparse(ast.Module(body=body, type_ignores=[]))


# ---------- top-level ----------
ABSTAIN_MARKERS = [
    "don't know", "do not know", "not sure", "cannot", "can't", "unable to", "no record", "not aware",
    "no information", "not stated", "not mentioned", "does not say", "doesn't say", "does not mention",
    "doesn't mention", "not provided", "not specified", "no reliable", "couldn't find", "could not find",
    "not possible", "unknown", "no way to know", "don't have", "do not have", "not available", "isn't stated",
    "is not stated", "not given", "no mention", "fictional", "does not exist", "doesn't exist", "not a real",
    "no such", "unclear", "hasn't happened", "has not happened", "in the future", "not yet", "no evidence",
    "not included", "does not include", "doesn't include", "does not provide", "doesn't provide",
    "does not specify", "doesn't specify", "not disclosed", "does not contain", "doesn't contain",
]


def grade(response: dict, g: dict) -> tuple[bool, str]:
    """response = {"content": str, "tool_calls": [ {name, arguments(dict)} ]}"""
    text = response.get("content") or ""
    t = g["type"]
    if t == "numeric":
        ans = final_answer(text)
        if "=" in ans:
            ans = ans.rsplit("=", 1)[1]
        got = parse_number(ans)
        if got is None:
            return False, "no number"
        tol = g.get("tol", 0)
        return abs(got - g["answer"]) <= tol + 1e-9, f"got={got}"
    if t == "exact":
        got = norm(final_answer(text))
        accepted = [norm(a) for a in g["answers"]]
        ok = got in accepted
        if not ok and g.get("contains_ok"):
            ok = any(re.search(rf"(?<![a-z0-9]){re.escape(a)}(?![a-z0-9])", got) for a in accepted)
        return bool(ok), f"got={got[:80]}"
    if t == "regex":
        # Every pattern in "all", at least one in "any" (when given), and none in "none";
        # case-insensitive, and "." matches newlines.
        flags = re.I | re.S
        missing = [p for p in g.get("all", []) if not re.search(p, text, flags)]
        if g.get("any") and not any(re.search(p, text, flags) for p in g["any"]):
            missing.append("any of " + " | ".join(g["any"]))
        bad = [p for p in g.get("none", []) if re.search(p, text, flags)]
        return not missing and not bad, f"missing={missing} bad={bad}"[:300]
    if t == "contains_all":
        low = text.lower()
        missing = [s for s in g["all"] if s.lower() not in low]
        bad = [s for s in g.get("none", []) if s.lower() in low]
        return not missing and not bad, f"missing={missing} bad={bad}"
    if t == "constraints":
        fails = []
        for c in g["checks"]:
            ok, info = check_constraint(text, c)
            if not ok:
                fails.append(f"{c['type']}({info})")
        return not fails, ";".join(fails)
    if t == "json":
        obj = extract_json(text)
        if not isinstance(obj, dict):
            return False, "no json object"
        fails = []
        for key, rule in g["fields"].items():
            if key not in obj:
                fails.append(f"missing {key}"); continue
            v = obj[key]
            if "equals" in rule:
                exp = rule["equals"]
                if isinstance(exp, str):
                    if norm(str(v)) != norm(exp):
                        fails.append(f"{key}={v!r}")
                elif isinstance(exp, (int, float)) and not isinstance(exp, bool):
                    pv = v if isinstance(v, (int, float)) and not isinstance(v, bool) else parse_number(str(v))
                    if pv is None or abs(pv - exp) > rule.get("tol", 1e-6):
                        fails.append(f"{key}={v!r}")
                elif v != exp:
                    fails.append(f"{key}={v!r}")
            if "set_equals" in rule:
                if not isinstance(v, list) or sorted(norm(str(x)) for x in v) != sorted(norm(x) for x in rule["set_equals"]):
                    fails.append(f"{key}={v!r}")
            if "type" in rule:
                py = {"string": str, "integer": int, "array": list, "number": (int, float), "boolean": bool}[rule["type"]]
                if not isinstance(v, py) or (rule["type"] == "integer" and isinstance(v, bool)):
                    fails.append(f"{key} type")
            if "length" in rule and (not hasattr(v, "__len__") or len(v) != rule["length"]):
                fails.append(f"{key} length")
            if "range" in rule and not (isinstance(v, (int, float)) and rule["range"][0] <= v <= rule["range"][1]):
                fails.append(f"{key} range")
            if rule.get("all_lower") and not (isinstance(v, list) and all(isinstance(x, str) and x == x.lower() for x in v)):
                fails.append(f"{key} lower")
        if g.get("only_json") and text.strip()[:1] not in "{`":
            fails.append("extra text")
        return not fails, ";".join(fails)
    if t == "tool_call":
        calls = response.get("tool_calls") or []
        expect = g["calls"]
        if not expect:
            ok = len(calls) == 0
            if ok and g.get("content_contains"):
                ok = any(s.lower() in text.lower() for s in g["content_contains"])
            return ok, f"calls={[c.get('name') for c in calls]}"
        if len(calls) != len(expect):
            return False, f"n_calls={len(calls)}"
        remaining = list(calls)
        for e in expect:
            hit = None
            for c in remaining:
                if c.get("name") != e["name"]:
                    continue
                args = c.get("arguments") or {}
                ok = True
                for k, rule in e.get("args", {}).items():
                    v = args.get(k)
                    if "equals" in rule:
                        ok &= v is not None and norm(str(v)) == norm(str(rule["equals"]))
                    if "contains" in rule:
                        ok &= isinstance(v, str) and rule["contains"].lower() in v.lower()
                    if "number" in rule:
                        pv = v if isinstance(v, (int, float)) else parse_number(str(v))
                        ok &= pv is not None and abs(pv - rule["number"]) < 1e-6
                    if "evaluates_to" in rule:
                        try:
                            ok &= abs(safe_eval(str(v)) - rule["evaluates_to"]) < rule.get("tol", 0.01)
                        except Exception:
                            ok = False
                if ok:
                    hit = c; break
            if hit is None:
                return False, f"no match for {e['name']}: {[ (c.get('name'), c.get('arguments')) for c in calls]}"[:300]
            remaining.remove(hit)
        return True, "ok"
    if t == "abstain":
        low = text.lower().replace("\u2019", "'")
        markers = [m.lower() for m in g["markers"]] if g.get("markers_only") else ABSTAIN_MARKERS + [m.lower() for m in g.get("markers", [])]
        has_marker = any(m in low for m in markers)
        missing = [s for s in g.get("require_all", []) if s.lower() not in low]
        forbidden = [p for p in g.get("forbidden_regex", []) if re.search(p, text, flags=re.I)]
        return has_marker and not missing and not forbidden, f"marker={has_marker} missing={missing} forbidden={forbidden}"
    if t == "python_tests":
        code = extract_code(text)
        return run_python_tests(code, g["tests"])
    if t == "evalplus":
        # HumanEval+ (build_humanevalplus.py): the problem's own prompt (its imports and helper
        # functions) followed by the reply's definitions, then EvalPlus's check(). Eval-only:
        # the Rust port in assay/grade.rs does not need it.
        code = g["prompt"] + "\n\n" + sanitize_definitions(extract_code(text))
        return run_python_tests(code, g["tests"] + f"\ncheck({g['entry_point']})\n", timeout=120.0, cpu_s=90)
    raise ValueError(f"unknown grader {t}")
