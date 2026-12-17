# Trail Projects

Small, realistic code projects, each with a request a developer would give a coding assistant:
fix a bug whose cause may sit in another file than its symptom, add a feature, debug from a
report or a traceback, refactor across files, or fix a performance problem. The assistant works
in a copy of the project with tools (list, read, search, edit, write, run commands, git diff).
Afterwards the grader puts the protected test files back as they were, adds hidden tests and
runs the project's test command. The task passes when that command exits with status 0.

This file is for the people who write and maintain the projects. The code that loads, runs and
grades them is `eval/agent_common.py`; the validator is `eval/check_projects.py`.

## One project

```
eval/projects/<id>/
  task.json   what the assistant is asked, how the result is graded, notes for maintainers
  repo/       the project as the assistant receives it
  hidden/     hidden tests, at the paths task.json lists, copied in at grading time
  solution/   the reference fix: complete copies of only the files it changes or adds
```

### task.json

| Field | Rules |
|---|---|
| `id` | The folder's name: lowercase letters and digits joined by hyphens. By convention `py-<topic>` or `js-<topic>`. |
| `split` | `test` (measured) or `dev` (for tuning the agent; never reported as a result). |
| `title` | A short name for reports. |
| `kind` | `bugfix`, `feature`, `debug`, `refactor` or `performance`. |
| `lang` | `python` or `javascript`. |
| `difficulty` | `easy`, `medium` or `hard` (see below). |
| `prompt` | The request exactly as the assistant sees it. Nothing else from task.json is shown. |
| `test_command` | Exactly `python3 -m unittest -q` for Python, `node --test` for JavaScript. It is split with `shlex`, never run through a shell. |
| `hidden` | Relative paths of the hidden test files, each present under `hidden/`. Python: `tests/test_hidden_<topic>.py`; JavaScript: `test/hidden_<topic>.test.js`. Other names are refused because the test runner would not find them. |
| `protected` | Files or folders restored exactly to `repo/`'s version before the tests run; files the assistant added there are removed. Must include the visible tests' folder (`tests` or `test`); for JavaScript, list `package.json` too. |
| `timeout_seconds` | 10 to 600: the limit for each of the two test runs. |
| `notes` | For maintainers only: the cause, the reference fix, what the hidden tests check and which partial fixes they reject. |

`agent_common.load_task()` refuses a task.json with a missing, unknown or malformed field and
names every problem it found. A folder without task.json is ignored by `load_tasks()` (so a
project can be built in place) but reported by the validator.

### repo/

- `README.md`: what the project is, how to run its tests, and the documented behaviour the task
  relies on. Hidden tests may only assert what this README, the prompt, docstrings or the visible
  tests state, so write the rules down here.
- 3 to 7 source files, 120 to 450 lines of source in all, no file over 160 lines (counted as
  physical lines; tests and empty files do not count as source).
- Visible tests: 20 to 120 lines. Python: a `tests/` package (with `__init__.py`) of `unittest`
  test cases. JavaScript: `package.json` with `"type": "module"` and `test/*.test.js` files
  using `node:test` and `node:assert/strict`.
- Standard library only: Python 3.9 syntax (`from __future__ import annotations` lets you
  write `int | None` in annotations), Node 18 built-ins with ESM. The machine that validates has
  Python 3.13 and Node 22, so a newer feature can pass the validator and still break on the
  versions we promise; the validator only catches Python grammar.
- Realistic code with docstrings or JSDoc, written new for this benchmark, never copied from
  an existing project.
- Nothing that points at the defect: no "BUG", "FIXME", "XXX", "TODO", "HACK", "wrong" or
  "broken" in the code (the validator rejects these words anywhere in `repo/`'s code, tests
  included), and no comment near the faulty lines that a real project would not have.

### hidden/ and solution/

`hidden/` holds exactly the files listed in `hidden`, at those relative paths. `solution/` holds
complete files, not patches, at their paths in the project. The solution must not touch a
protected path (grading would undo it), and `repo/` must not contain a copy of any hidden or
solution file.

## How a run is graded

1. `prepare_workspace(task, dest)` copies `repo/` to a new folder (without `.git`, `__pycache__`
   or `*.pyc`), runs `git init` and makes one commit, "Initial commit", with a fixed author and
   date. The commit is the same every time, and neither the system's nor the user's git
   configuration is read. `git diff` and `git status` then show exactly what the assistant
   changed. Give the workspace a neutral name such as `<run>/project`: the assistant can see
   its path, and a task id would hint at the answer.
2. The assistant works there. The runners give it commands through `run_command()` and diffs
   through `git_diff()`, which behave as Waystone's own tools do; `changed_files()` lists what
   differs from the commit.
3. `grade(task, workspace, scratch)` copies the workspace without `.git` and bytecode to
   `scratch/grade` (made fresh; links are copied as links, pipes and devices left out). It
   records which protected files the assistant changed, added or deleted (`tests_modified`,
   entries like `M tests/test_statement.py`), restores every protected path from `repo/`, and
   runs the test command (`visible_passed`). Then it copies the hidden files in and runs the
   command again in the same folder (`passed`, `code`, `output_tail`, `seconds`). The
   workspace itself is never modified.

A changed test does not fail a run by itself (it is restored anyway), but `tests_modified` is
reported so that a reader can see an assistant that edited tests instead of code.

### The sandbox

Every program the benchmark runs on a project, the tests and the assistant's commands alike,
goes through `sandbox_run()`, which applies the isolation of Waystone's own sandbox
(`crates/core/src/sandbox.rs`):

- bubblewrap with new user, pid, ipc, uts and cgroup namespaces and no network
  (`--unshare-net`): not even services on the host's loopback can be reached;
- the whole file system read-only, a private empty `/tmp`, and only the listed folders
  writable (the project folder for test runs; nothing for git queries);
- credential locations hidden: Waystone's list (`~/.ssh`, `~/.aws`, `~/.config/gh`,
  `~/.npmrc`, ...), plus `~/.claude`, `~/.claude.json` and Waystone's data folder. Hidden folders
  appear empty and hidden files cannot be opened;
- no capabilities: started by root, bubblewrap lets the program keep all of root's
  capabilities, enough to unmount the hidden folders and remount the file system writable, so
  a run as root adds `--cap-drop ALL` (Waystone's own sandbox does not do this yet);
- a clean environment: `PATH` from the parent, `HOME=/tmp/home` (writable, private to the run),
  `PYTHONDONTWRITEBYTECODE=1`, `PYTHONHASHSEED=0`, `LANG=C.UTF-8`, and never a proxy variable;
- Waystone's limits (no core dumps, CPU time, 256 MiB per written file), a wall-clock time limit
  that kills the sandbox's whole process tree, and output capped at its first and last 128 KiB
  per stream.

There is no unsandboxed fallback. When bubblewrap is missing or cannot start, or the test
program is not installed, `sandbox_run()` raises `RuntimeError`: a failure of the harness is
never scored as a failure of the assistant.

### What grading does not catch

The protected tests are restored, but the rest of the project is the assistant's. An assistant
that wants to cheat could shadow a module the test runner imports (a `unittest.py` at the
project root is imported by `python3 -m unittest`), or, on a performance task, compute results
ahead of time and store them in the project. Hidden tests that use inputs the assistant cannot
anticipate make the second harder. Review `changed_files()` and the diff of passing runs when a
result looks too good.

## Writing a good task

**Prompts** read like a developer's message: one to eight sentences, possibly with a pasted
traceback or bug report. They name the observable problem or the wanted interface, never the
faulty line. A feature prompt states the interface exactly (names, arguments, output format),
because the hidden tests can only rely on what the prompt or the repo states.

**Difficulty**

- easy: one clear cause, in one file;
- medium: the cause sits in another file than the symptom, or two or three files change;
- hard: the fix needs an invariant understood across modules, several coordinated changes, or
  care with subtle edge cases.

**Kinds**: `bugfix` (a defect with a visible failing test), `feature` (new behaviour with an
exact interface), `debug` (start from a report or traceback; the visible tests may all pass),
`refactor` (restructure across files without changing behaviour; the hidden tests check the new
structure and the old behaviour), `performance` (same results, much faster).

## Fairness rules for hidden tests

- Every assertion follows from the prompt, the README, docstrings or the visible tests.
- They test behaviour, not an implementation: any correct fix passes. Do not assert on private
  names, on how many times something is called, or on the exact text of an error message the
  repo does not document.
- They are thorough enough that a partial fix fails, and so does a fix that special-cases the
  visible test: use other inputs than the visible tests, both signs, empty and boundary cases,
  and a broad generated sweep where a rule applies to many inputs. Try two or three plausible
  partial fixes against `grade()` and record in `notes` which ones the hidden tests reject.
- Deterministic: no wall clock, no randomness without a fixed seed, no dependence on dict or set
  order or on `PYTHONHASHSEED` (the validator's second run uses another seed).
- Fast: the whole suite takes a few seconds with the reference fix; the validator refuses 30
  seconds or more. A performance task's hidden test must still end within 60 seconds on the
  original code. Pick sizes so that the slow version takes 15 to 40 seconds on this machine
  and the fixed one under a second, then assert a generous bound such as 6 seconds.
- Quiet: a generated sweep collects its mismatches and fails once with the first few, rather
  than producing thousands of failure messages.
- Tests run with the project folder as their working folder, writable, and with `/tmp`
  writable. The visible and the hidden run share that folder, so tests must not leave files
  behind there; use `tempfile`. There is no network.

## Adding a project

1. Copy the shape of `py-ledger-rounding/`; choose an id and make the folder name match.
2. Write `repo/`: README first (the rules the task depends on), then the source, then the
   visible tests. For a bug fix, make one visible test fail for the reported reason.
3. Write the reference fix in `solution/` and the hidden tests in `hidden/`.
4. Validate, on a quiet machine and one project at a time:

   ```bash
   nice -n 10 python3 eval/check_projects.py --tasks <id>
   ```

   `--keep` leaves the graded folders in place to inspect. Without `--tasks` every project is
   checked; `--split test|dev|all` picks the split.
5. Try partial fixes against `grade()` and note in `notes` which ones the hidden tests reject.

### What the validator checks

For each task: task.json is valid; `repo/` holds no copy of a hidden or solution file and no file
at a hidden test's path; `hidden/` holds only the listed files; the solution leaves the protected
paths alone; the size limits; the README and the test layout; no signposting words; Python files
parse as Python 3.9. Then, in the sandbox:

| Run | Must |
|---|---|
| untouched repo, visible tests | (recorded: pass or fail) |
| untouched repo + hidden tests | fail; a performance task within 70 seconds |
| hidden tests alone on the untouched repo, when the visible tests already fail there | fail, so that the hidden tests catch the problem by themselves |
| repo + solution + hidden tests, run twice, the second time with `PYTHONHASHSEED=1` | pass both times, each in under 30 seconds, with more tests reported than the visible run (the runner found the hidden tests) |

It prints one line per task, with any problems indented below it, and exits with status 1 when
there is a problem (2 when the sandbox cannot run).

## The template: py-ledger-rounding

A household bookkeeping package (`ledger/money.py`, `accounts.py`, `statement.py`, `cli.py`).
Its README and money.py's docstring state the rounding rules: exact decimal amounts, whole cents
with ROUND_HALF_UP whenever an amount is multiplied or split, and splits whose parts differ by at
most a cent, add up exactly to the original and give the extra cents to the first parts. Money
goes through `float` and `round()` instead, so a statement's total (the sum of the month's bills)
can differ by a cent from the sum of the shares printed above it. The symptom shows in the
statement; the cause is in money.py. Its `notes` list the partial fixes its hidden tests reject.
