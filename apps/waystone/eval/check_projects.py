#!/usr/bin/env python3
"""Validate the Trail Projects before anything is measured on them.

    python3 eval/check_projects.py [--split test|dev|all] [--tasks id,id] [--keep]

Prints one line per task, with its problems indented below it, and exits with status 1 when
any task has a problem (2 when the sandbox cannot run at all). Per task:

- task.json is valid (agent_common.load_task);
- repo/ holds no copy of a hidden or solution file, hidden/ holds only the listed files, and
  the solution leaves the protected paths alone (grading would undo it there);
- size: 3 to 7 source files, 120 to 450 source lines in all, no file over 160 lines, 20 to
  120 lines of visible tests; the README and the test layout are there;
- no signposting words (bug, fixme, xxx, wrong, broken, hack, todo) in repo/'s code, and
  Python files parse as Python 3.9 (grammar only: new library calls are not caught);
- in the sandbox, through agent_common.grade(): the untouched repo with its visible tests
  (recorded, pass or fail); the untouched repo with the hidden tests added must fail (a
  performance task within 70 seconds); when the visible tests already fail, the hidden tests
  alone must fail too, so that they catch the problem by themselves; repo + solution + hidden
  tests must pass twice, the second time with PYTHONHASHSEED=1, each run in under 30 seconds,
  and the hidden tests must add to the number of tests the runner reports.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import agent_common as ac  # noqa: E402

CODE_SUFFIXES = (".py", ".js", ".mjs", ".cjs")
SOURCE_FILES = (3, 7)
SOURCE_LINES = (120, 450)
MAX_FILE_LINES = 160
TEST_LINES = (20, 120)
PASS_SECONDS = 30.0
PYTHON_FLOOR = (3, 9)
PERFORMANCE_FAIL_SECONDS = 70.0
SIGNPOSTS = re.compile(r"\b(?:bugs?|buggy|fixme|xxx|wrong(?:ly)?|broken|hack(?:s|y|ed)?|todo)\b", re.IGNORECASE)
TEST_COUNT = re.compile(r"^(?:Ran (\d+) tests? in |# tests (\d+)\s*$|\u2139 tests (\d+)\s*$)", re.MULTILINE)


def files_under(root: Path) -> list[str]:
    """Relative paths of the files under root, sorted; bytecode and node_modules left out."""
    if not root.is_dir():
        return []
    found = []
    for path in root.rglob("*"):
        rel = path.relative_to(root).as_posix()
        parts = rel.split("/")
        if path.is_file() and "__pycache__" not in parts and "node_modules" not in parts and not rel.endswith(".pyc"):
            found.append(rel)
    return sorted(found)


def is_test_file(rel: str) -> bool:
    parts = rel.split("/")
    name = parts[-1]
    return (parts[0] in ("tests", "test") or name.startswith("test_")
            or name.endswith(("_test.py", ".test.js", ".test.mjs", ".test.cjs")))


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def static_checks(task: dict) -> tuple[list[str], dict]:
    folder = Path(task["dir"])
    repo, hidden, solution = folder / "repo", folder / "hidden", folder / "solution"
    problems = []
    solution_files = files_under(solution)
    if not solution_files:
        problems.append("solution/ is missing or empty")
    for rel in solution_files:
        if any(rel == p or rel.startswith(p + "/") for p in task["protected"]):
            problems.append(f"solution/{rel} is inside a protected path: grading would undo it")
    extra_hidden = sorted(set(files_under(hidden)) - set(task["hidden"]))
    if extra_hidden:
        problems.append("hidden/ has files task.json does not list: " + ", ".join(extra_hidden))
    for rel in task["hidden"]:
        if (repo / rel).exists():
            problems.append(f"repo/{rel} exists, but that is a hidden test's path")
    originals = {}
    for label, base, rels in (("hidden", hidden, task["hidden"]), ("solution", solution, solution_files)):
        for rel in rels:
            data = (base / rel).read_bytes()
            if data.strip():
                originals[hashlib.sha256(data).hexdigest()] = f"{label}/{rel}"
    repo_files = files_under(repo)
    for rel in repo_files:
        data = (repo / rel).read_bytes()
        twin = originals.get(hashlib.sha256(data).hexdigest()) if data.strip() else None
        if twin:
            problems.append(f"repo/{rel} is a copy of {twin}")

    code = [rel for rel in repo_files if rel.endswith(CODE_SUFFIXES)]
    tests = [rel for rel in code if is_test_file(rel)]
    lines = {rel: len(read_text(repo / rel).splitlines()) for rel in code}
    sources = [rel for rel in code if rel not in tests and read_text(repo / rel).strip()]
    source_lines = sum(lines[rel] for rel in sources)
    test_lines = sum(lines[rel] for rel in tests)
    if not SOURCE_FILES[0] <= len(sources) <= SOURCE_FILES[1]:
        problems.append(f"{len(sources)} source files; the limit is {SOURCE_FILES[0]} to {SOURCE_FILES[1]}")
    if not SOURCE_LINES[0] <= source_lines <= SOURCE_LINES[1]:
        problems.append(f"{source_lines} source lines; the limit is {SOURCE_LINES[0]} to {SOURCE_LINES[1]}")
    for rel in sources:
        if lines[rel] > MAX_FILE_LINES:
            problems.append(f"{rel} has {lines[rel]} lines; the limit is {MAX_FILE_LINES}")
    if not TEST_LINES[0] <= test_lines <= TEST_LINES[1]:
        problems.append(f"{test_lines} lines of visible tests; the limit is {TEST_LINES[0]} to {TEST_LINES[1]}")
    if not (repo / "README.md").is_file():
        problems.append("repo/README.md is missing")
    if task["lang"] == "python" and not (repo / "tests" / "__init__.py").is_file():
        problems.append("repo/tests/__init__.py is missing: the tests must be a package")
    if task["lang"] == "javascript":
        try:
            package = json.loads(read_text(repo / "package.json"))
            if package.get("type") != "module":
                problems.append('repo/package.json must say "type": "module"')
        except (OSError, ValueError) as error:
            problems.append(f"repo/package.json cannot be read: {error}")
    for base, rels in ((repo, code), (hidden, task["hidden"]), (solution, solution_files)):
        for rel in rels:
            if rel.endswith(".py"):
                try:
                    ast.parse(read_text(base / rel), filename=rel, feature_version=PYTHON_FLOOR)
                except SyntaxError as error:
                    problems.append(f"{base.name}/{rel}:{error.lineno}: not Python {PYTHON_FLOOR[0]}.{PYTHON_FLOOR[1]} "
                                    f"syntax ({error.msg})")
    for rel in code:
        for number, line in enumerate(read_text(repo / rel).splitlines(), 1):
            for match in SIGNPOSTS.finditer(line):
                problems.append(f"signposting word {match.group(0)!r} at repo/{rel}:{number}")
    info = {"sources": len(sources), "source_lines": source_lines, "longest": max((lines[r] for r in sources), default=0),
            "test_lines": test_lines, "solution_files": solution_files}
    return problems, info


def test_count(text: str):
    counts = [int(next(g for g in match.groups() if g)) for match in TEST_COUNT.finditer(text)]
    return counts[-1] if counts else None


def verdict(passed: bool) -> str:
    return "pass" if passed else "fail"


def dynamic_checks(task: dict, info: dict, work: Path) -> tuple[list[str], list[str]]:
    """Runs in the sandbox. Returns (problems, summary parts)."""
    folder = Path(task["dir"])
    problems, summary = [], []

    original = ac.prepare_workspace(task, work / "original")
    first = ac.grade(task, original, work / "original-scratch")
    summary.append(f"visible on original: {verdict(first['visible_passed'])}")
    summary.append(f"original + hidden: {verdict(first['passed'])} {first['seconds']:.1f}s")
    if first["tests_modified"]:
        problems.append("grading the untouched repo reports changed tests: " + ", ".join(first["tests_modified"]))
    if first["passed"]:
        problems.append("the untouched repo passes with the hidden tests: they do not catch the problem")
    if task["kind"] == "performance":
        if first["timed_out"]:
            problems.append(f"the untouched repo + hidden tests hit the {task['timeout_seconds']} s time limit")
        elif first["seconds"] >= PERFORMANCE_FAIL_SECONDS:
            problems.append(f"the untouched repo + hidden tests took {first['seconds']:.1f} s; "
                            f"they must fail within {PERFORMANCE_FAIL_SECONDS:.0f} s")
    elif first["timed_out"]:
        problems.append(f"the untouched repo + hidden tests hit the {task['timeout_seconds']} s time limit")

    if not first["visible_passed"]:
        alone = work / "hidden-alone"
        ac.copy_tree(folder / "repo", alone)
        for rel in task["hidden"]:
            ac.place_file(folder / "hidden" / rel, alone, rel)
        run = ac.run_tests(task, alone, extra_args=task["hidden"])
        passed = run["code"] == 0 and not run["timed_out"]
        summary.append(f"hidden alone on original: {verdict(passed)}")
        if passed:
            problems.append("the hidden tests alone pass on the untouched repo: only the visible tests catch the problem")

    solved = ac.prepare_workspace(task, work / "solved")
    for rel in info["solution_files"]:
        ac.place_file(folder / "solution" / rel, solved, rel)
    times, counts, solved_every_time = [], None, True
    for attempt, env in ((1, None), (2, {"PYTHONHASHSEED": "1"})):
        result = ac.grade(task, solved, work / f"solved-scratch-{attempt}", env=env)
        times.append(f"{result['seconds']:.1f}s")
        solved_every_time &= result["passed"]
        if not result["passed"]:
            problems.append(f"repo + solution + hidden tests fail (run {attempt}"
                            f"{', PYTHONHASHSEED=1' if env else ''}):\n" + indent(last_lines(result["output_tail"], 1500)))
        elif result["seconds"] >= PASS_SECONDS:
            problems.append(f"repo + solution + hidden tests took {result['seconds']:.1f} s (run {attempt}); "
                            f"the limit is {PASS_SECONDS:.0f} s")
        if result["tests_modified"]:
            problems.append("the solution changes protected files: " + ", ".join(result["tests_modified"]))
        if attempt == 1:
            counts = (test_count(result["visible_output_tail"]), test_count(result["output_tail"]))
    summary.append(f"solution + hidden: {verdict(solved_every_time)} {', '.join(times)}")
    visible_count, total_count = counts
    if visible_count is None or total_count is None:
        summary.append("test counts unknown")
    else:
        summary.append(f"tests {visible_count} -> {total_count}")
        if total_count <= visible_count:
            problems.append(f"the hidden tests add no tests to the run ({visible_count} -> {total_count}): "
                            "the test runner does not find them")
    return problems, summary


def last_lines(text: str, limit: int) -> str:
    """The end of `text`, at most `limit` characters, starting at a line boundary."""
    if len(text) <= limit:
        return text
    tail = text[-limit:]
    return tail[tail.find("\n") + 1:] if "\n" in tail else tail


def indent(text: str) -> str:
    return "\n".join("      " + line for line in text.splitlines())


def check(task_id: str, split: str, work_root: Path) -> tuple[bool, list[str]] | None:
    """Validate one task. Returns (ok, printed lines), or None when it is not in the split."""
    try:
        task = ac.load_task(task_id)
    except ValueError as error:
        return False, [f"{task_id}  PROBLEMS", f"  - {error}"]
    if split != "all" and task["split"] != split:
        return None
    label = f"{task['id']}  [{task['split']} {task['kind']} {task['lang']} {task['difficulty']}]"
    problems, info = static_checks(task)
    work = work_root / task["id"]
    work.mkdir(parents=True)
    dynamic, summary = dynamic_checks(task, info, work)
    problems += dynamic
    summary.append(f"source {info['sources']} files/{info['source_lines']} lines (longest {info['longest']})")
    summary.append(f"visible tests {info['test_lines']} lines")
    head = f"{label}  {'OK' if not problems else 'PROBLEMS'}  " + "; ".join(summary)
    return not problems, [head] + [f"  - {problem}" for problem in problems]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--split", choices=("test", "dev", "all"), default="all")
    parser.add_argument("--tasks", help="comma-separated task ids (default: every project)")
    parser.add_argument("--keep", action="store_true", help="keep the work folders and print where they are")
    args = parser.parse_args(argv)
    try:
        ac.check_sandbox()
    except RuntimeError as error:
        print(error, file=sys.stderr)
        return 2
    if args.tasks:
        ids = list(dict.fromkeys(i.strip() for i in args.tasks.split(",") if i.strip()))
        orphans = []
    else:
        folders = sorted(p for p in ac.PROJECTS_DIR.iterdir() if p.is_dir() and not p.name.startswith((".", "_")))
        ids = [p.name for p in folders if (p / "task.json").is_file()]
        orphans = [p.name for p in folders if not (p / "task.json").is_file()]
    work_root = Path(tempfile.mkdtemp(prefix="trail-projects-check-"))
    failed = checked = 0
    try:
        for name in orphans:
            print(f"{name}  PROBLEMS\n  - no task.json in projects/{name}", flush=True)
            failed += 1
        for task_id in ids:
            try:
                outcome = check(task_id, args.split, work_root)
            except RuntimeError as error:
                # The harness could not run (sandbox or git): not a verdict on the project.
                print(f"{task_id}  ERROR  could not run the checks: {error}", flush=True)
                return 2
            if outcome is None:
                continue
            ok, lines = outcome
            checked += 1
            failed += not ok
            print("\n".join(lines), flush=True)
    finally:
        if args.keep:
            print(f"work folders kept in {work_root}")
        else:
            shutil.rmtree(work_root, ignore_errors=True)
    print(f"{checked} task(s) checked, {failed - len(orphans)} with problems"
          + (f"; {len(orphans)} project folder(s) without task.json" if orphans else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
