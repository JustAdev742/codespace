#!/usr/bin/env python3
"""Builds tasks/dev.json: harder code and debug tasks for developing Waystone's checker for
generated code (generated test inputs plus execution-agreement voting across sampled programs).

    python3 eval/build_devset.py

The set is kept apart from Trail (tasks/trail.json), the held-out benchmark, which this builder
never reads, and from the on-device calibration set: it refuses any function or class name that
build_calibration.py already defines. The specifications are original.

Every task is verified when the set is built:
  - each reference solution passes its hidden tests;
  - each code task carries at least three plausible wrong versions ("mutants": an off-by-one, a
    missed edge case, the wrong exception, a wrong tie-break...) and the tests must reject them
    all, which shows that the tests discriminate;
  - each debug task's buggy code fails its tests, while the fix passes them.
The task format and the grader are those of build_calibration.py: a python_tests grader run by
graders.run_python_tests. Each task also records its reference solution and its mutants or
buggy code, so a checker can be measured on known-wrong programs as well as on model output.
"""
from __future__ import annotations

import ast
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from graders import run_python_tests  # noqa: E402

# The request wording of the calibration set, copied rather than imported so that a later edit
# there cannot silently change these prompts between two measurements.
CODE_INTRO = ("Write Python 3 code (standard library only). Reply with a single ```python code block containing the "
              "complete solution and nothing else.\n\n")
DEBUG_INTRO = ("The Python code below has a bug. Fix it. Reply with a single ```python code block containing the complete "
               "corrected code and nothing else.\n\n")
MAX_TOKENS = 900

# Put in front of every test file that checks exceptions: `assert raises(ValueError, f, x)`.
RAISES = '''
def raises(exc, fn, *args, **kwargs):
    try:
        fn(*args, **kwargs)
    except exc:
        return True
    except Exception:
        return False
    return False
'''

CODE: list[dict] = []
DEBUG: list[dict] = []


def code(n, level, topic, spec, ref, tests, mutants, examples=False):
    """A code task. Each mutant is (name, old, new) or (name, [(old, new), ...]): text edits that
    must each match the reference exactly once."""
    CODE.append(dict(n=n, level=level, topic=topic, spec=spec, ref=ref, tests=tests, mutants=mutants, examples=examples))


def debug(n, level, topic, symptom, buggy, fixed, tests, examples=False):
    DEBUG.append(dict(n=n, level=level, topic=topic, spec=symptom, buggy=buggy, ref=fixed, tests=tests, examples=examples))


# ================================================================ code tasks
code(1, 3, "string parsing: data sizes",
     "Write a function `parse_size(text: str) -> int` that converts a human-readable data size into a number of "
     "bytes. The text is a number, optionally followed by spaces and a unit, and whitespace around the whole text "
     "is ignored. The number is one or more digits, optionally followed by a decimal point and one or more further "
     "digits; there is no sign and no exponent. The units are `B` (one byte), `KB`, `MB` and `GB` (10^3, 10^6 and "
     "10^9 bytes) and `KiB`, `MiB` and `GiB` (2^10, 2^20 and 2^30 bytes), matched without regard to case; a number "
     "with no unit is a count of bytes. The result must be exact, with no floating-point error: for example "
     "`\"0.3 KB\"` is 300 and `\"1.5KiB\"` is 1536. Raise ValueError when the text does not have this form, when the "
     "unit is unknown, and when the size is not a whole number of bytes.",
     r'''
import re
from fractions import Fraction

_UNITS = {"b": 1, "kb": 1000, "mb": 1000 ** 2, "gb": 1000 ** 3,
          "kib": 1024, "mib": 1024 ** 2, "gib": 1024 ** 3}


def parse_size(text):
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*([A-Za-z]*)\s*", text)
    if not m:
        raise ValueError(f"not a size: {text!r}")
    unit = m.group(2).lower() or "b"
    if unit not in _UNITS:
        raise ValueError(f"unknown unit: {m.group(2)!r}")
    size = Fraction(m.group(1)) * _UNITS[unit]
    if size.denominator != 1:
        raise ValueError("not a whole number of bytes")
    return int(size)
''',
     r'''
assert parse_size("512") == 512
assert parse_size("0.3 KB") == 300
assert parse_size("1.5KiB") == 1536
assert parse_size("  2 gib ") == 2 * 1024 ** 3
assert parse_size("10 MB") == 10_000_000
assert parse_size("1.25 MiB") == 1_310_720
assert parse_size("4.1 GB") == 4_100_000_000
assert parse_size("2.01 kb") == 2010
assert parse_size("7 b") == 7
assert raises(ValueError, parse_size, "1.5 B")
assert raises(ValueError, parse_size, "12 XB")
assert all(raises(ValueError, parse_size, t) for t in ["", "KB", "-3 KB", "1. KB", ".5 KB", "1e3", "2 K B"])
''',
     [("float arithmetic, truncated",
       '    size = Fraction(m.group(1)) * _UNITS[unit]\n    if size.denominator != 1:\n'
       '        raise ValueError("not a whole number of bytes")\n    return int(size)',
       '    return int(float(m.group(1)) * _UNITS[unit])'),
      ("float arithmetic with a whole-number check",
       "size = Fraction(m.group(1)) * _UNITS[unit]\n    if size.denominator != 1:",
       "size = float(m.group(1)) * _UNITS[unit]\n    if not size.is_integer():"),
      ("unit matched case-sensitively", 'unit = m.group(2).lower() or "b"', 'unit = m.group(2) or "b"'),
      ("KB taken as 1024 bytes", '"kb": 1000,', '"kb": 1024,'),
      ("decimal point with no digits after it accepted", r"(\d+(?:\.\d+)?)", r"(\d+(?:\.\d*)?)")],
     examples=True)

code(2, 3, "tokenizer: expression language",
     "Write a function `tokenize(src: str) -> list` that splits a small expression language into tokens, returned "
     "as a list of `(kind, text)` tuples in order. Whitespace separates tokens and is otherwise skipped. The kinds "
     "are `\"NUM\"`: one or more digits, optionally followed by a decimal point and one or more digits; `\"NAME\"`: an "
     "ASCII letter or underscore followed by any number of ASCII letters, digits and underscores; `\"OP\"`: one of "
     "`**`, `//`, `==`, `!=`, `<=`, `>=`, `+`, `-`, `*`, `/`, `%`, `<`, `>` and `=`, where a two-character operator "
     "always wins over a one-character one at the same position; and `\"PUNCT\"`: one of `(`, `)` and `,`. A minus "
     "sign is always an operator, never part of a number. Raise ValueError when the text at some position does not "
     "start a token, which includes a decimal point that is not inside a number and an `!` that is not followed by "
     "`=`, and when a number is followed directly by a letter or an underscore.",
     r'''
import re

_TOKEN = re.compile(r"""
    (?P<NUM>\d+(?:\.\d+)?)
  | (?P<NAME>[A-Za-z_][A-Za-z0-9_]*)
  | (?P<OP>\*\*|//|==|!=|<=|>=|[-+*/%<>=])
  | (?P<PUNCT>[(),])
""", re.VERBOSE)


def tokenize(src):
    tokens = []
    i = 0
    while i < len(src):
        if src[i].isspace():
            i += 1
            continue
        m = _TOKEN.match(src, i)
        if not m:
            raise ValueError(f"unexpected {src[i]!r} at position {i}")
        end = m.end()
        if m.lastgroup == "NUM" and end < len(src) and (src[end].isalpha() or src[end] == "_"):
            raise ValueError(f"number followed by a name at position {i}")
        tokens.append((m.lastgroup, m.group()))
        i = end
    return tokens
''',
     r'''
assert tokenize("x1 = 3.25*(y_2+10)") == [("NAME", "x1"), ("OP", "="), ("NUM", "3.25"), ("OP", "*"), ("PUNCT", "("), ("NAME", "y_2"), ("OP", "+"), ("NUM", "10"), ("PUNCT", ")")]
assert tokenize("a**b//c%d") == [("NAME", "a"), ("OP", "**"), ("NAME", "b"), ("OP", "//"), ("NAME", "c"), ("OP", "%"), ("NAME", "d")]
assert tokenize("a<=b!=c>d==e") == [("NAME", "a"), ("OP", "<="), ("NAME", "b"), ("OP", "!="), ("NAME", "c"), ("OP", ">"), ("NAME", "d"), ("OP", "=="), ("NAME", "e")]
assert tokenize("") == []
assert tokenize(" \t\n ") == []
assert tokenize("f(_x, 2)") == [("NAME", "f"), ("PUNCT", "("), ("NAME", "_x"), ("PUNCT", ","), ("NUM", "2"), ("PUNCT", ")")]
assert tokenize("1 - -2") == [("NUM", "1"), ("OP", "-"), ("OP", "-"), ("NUM", "2")]
assert tokenize("x=-1.5") == [("NAME", "x"), ("OP", "="), ("OP", "-"), ("NUM", "1.5")]
assert tokenize("a = = b") == [("NAME", "a"), ("OP", "="), ("OP", "="), ("NAME", "b")]
assert tokenize("2*(x)") == [("NUM", "2"), ("OP", "*"), ("PUNCT", "("), ("NAME", "x"), ("PUNCT", ")")]
assert tokenize("x2y 007") == [("NAME", "x2y"), ("NUM", "007")]
assert all(raises(ValueError, tokenize, s) for s in ["2x", "3_", "3.", ".5", "1.2.3", "a $ b", "!x", "a ! b"])
''',
     [("one-character operators tried first",
       r"(?P<OP>\*\*|//|==|!=|<=|>=|[-+*/%<>=])", r"(?P<OP>[-+*/%<>=]|\*\*|//|==|!=|<=|>=)"),
      ("decimal point with no digits after it accepted", r"(?P<NUM>\d+(?:\.\d+)?)", r"(?P<NUM>\d+(?:\.\d*)?)"),
      ("number followed by a name not rejected",
       '        if m.lastgroup == "NUM" and end < len(src) and (src[end].isalpha() or src[end] == "_"):\n'
       '            raise ValueError(f"number followed by a name at position {i}")\n', ""),
      ("names may not start with an underscore",
       r"(?P<NAME>[A-Za-z_][A-Za-z0-9_]*)", r"(?P<NAME>[A-Za-z][A-Za-z0-9_]*)"),
      ("minus sign folded into numbers", r"(?P<NUM>\d+(?:\.\d+)?)", r"(?P<NUM>-?\d+(?:\.\d+)?)"),
      ("a lone ! accepted as an operator", "[-+*/%<>=])", "[-+*/%<>=!])")])

code(3, 2, "intervals: free time in a calendar",
     "Write a function `free_slots(busy: list, start: int, end: int, min_length: int) -> list` that finds free time "
     "in a day. Times are minutes after midnight. `busy` is a list of `(a, b)` pairs with `a < b`, each a busy period "
     "from `a` up to `b`; the pairs may come in any order, may overlap or touch each other, and may reach outside "
     "the window from `start` to `end`. Return the free periods inside that window as `(a, b)` tuples in time order, "
     "keeping only those that last at least `min_length` minutes (`min_length` is at least 1). Busy periods that "
     "touch leave no gap between them. Do not modify `busy`. Raise ValueError when `start` is greater than `end`.",
     r'''
def free_slots(busy, start, end, min_length):
    if start > end:
        raise ValueError("start is after end")
    slots = []
    cursor = start
    for a, b in sorted(busy):
        if a >= end:
            break
        if a - cursor >= min_length:
            slots.append((cursor, a))
        cursor = max(cursor, b)
    if end - cursor >= min_length:
        slots.append((cursor, end))
    return slots
''',
     r'''
assert free_slots([(540, 600), (660, 720)], 480, 1020, 30) == [(480, 540), (600, 660), (720, 1020)]
assert free_slots([(600, 700), (650, 660), (690, 750)], 540, 800, 1) == [(540, 600), (750, 800)]
assert free_slots([(600, 630), (630, 660)], 600, 700, 1) == [(660, 700)]
assert free_slots([(700, 720), (500, 530)], 480, 760, 1) == [(480, 500), (530, 700), (720, 760)]
assert free_slots([(500, 520), (550, 600)], 480, 600, 30) == [(520, 550)]
assert free_slots([(500, 520), (549, 600)], 480, 600, 30) == []
assert free_slots([(400, 500), (590, 700)], 480, 600, 1) == [(500, 590)]
assert free_slots([(0, 2000)], 480, 600, 1) == []
assert free_slots([], 480, 600, 120) == [(480, 600)]
assert free_slots([], 480, 600, 121) == []
assert free_slots([(100, 200)], 300, 300, 1) == []
b = [(700, 720), (500, 530)]
free_slots(b, 480, 760, 1)
assert b == [(700, 720), (500, 530)]
assert raises(ValueError, free_slots, [], 600, 480, 1)
''',
     [("a gap must be longer than min_length", "if a - cursor >= min_length:", "if a - cursor > min_length:"),
      ("a contained period moves the cursor back", "cursor = max(cursor, b)", "cursor = b"),
      ("sorts the caller's list in place", "    for a, b in sorted(busy):", "    busy.sort()\n    for a, b in busy:"),
      ("no error for a reversed window", '    if start > end:\n        raise ValueError("start is after end")\n', ""),
      ("periods that start before the window are skipped",
       "        if a >= end:\n            break\n",
       "        if a >= end:\n            break\n        if a < start:\n            continue\n")])

code(4, 2, "ranges: page selection",
     "Write a function `parse_pages(spec: str, total: int) -> list` for the page-range box of a print dialog. `spec` "
     "holds parts separated by commas, and spaces around a part are ignored. A part is a page number `n`, a range "
     "`a-b` (pages `a` to `b` inclusive), `a-` (from page `a` to the last page) or `-b` (from the first page to page "
     "`b`). Pages are numbered from 1 to `total`. Return the selected pages as a sorted list without repeats; for "
     "example, with 11 pages `\"1-3, 5, 9-\"` selects `[1, 2, 3, 5, 9, 10, 11]`. Raise ValueError for an empty spec "
     "or an empty part, a part of any other form, a page outside 1 to `total`, and a range whose first page is "
     "greater than its last.",
     r'''
import re


def parse_pages(spec, total):
    pages = set()
    for part in spec.split(","):
        part = part.strip()
        if re.fullmatch(r"\d+", part):
            first = last = int(part)
        else:
            m = re.fullmatch(r"(\d*)-(\d*)", part)
            if not m or not (m.group(1) or m.group(2)):
                raise ValueError(f"bad part: {part!r}")
            first = int(m.group(1)) if m.group(1) else 1
            last = int(m.group(2)) if m.group(2) else total
        if not (1 <= first <= total and 1 <= last <= total):
            raise ValueError(f"page out of range in {part!r}")
        if first > last:
            raise ValueError(f"backwards range {part!r}")
        pages.update(range(first, last + 1))
    return sorted(pages)
''',
     r'''
assert parse_pages("1-3, 5, 9-", 11) == [1, 2, 3, 5, 9, 10, 11]
assert parse_pages("-2", 5) == [1, 2]
assert parse_pages("4-", 4) == [4]
assert parse_pages("3,1,3,2-3", 5) == [1, 2, 3]
assert parse_pages(" 2 ", 2) == [2]
assert parse_pages("7-7", 9) == [7]
assert parse_pages("1-5", 5) == [1, 2, 3, 4, 5]
assert parse_pages("2-, -1", 3) == [1, 2, 3]
assert raises(ValueError, parse_pages, "0", 5)
assert raises(ValueError, parse_pages, "6", 5)
assert raises(ValueError, parse_pages, "2-6", 5)
assert raises(ValueError, parse_pages, "3-2", 5)
assert all(raises(ValueError, parse_pages, s, 5) for s in ["", "1,,2", "-", "1-2-3", "x", "2,"])
''',
     [("open range stops one page early",
       "last = int(m.group(2)) if m.group(2) else total", "last = int(m.group(2)) if m.group(2) else total - 1"),
      ("backwards range selects nothing", '        if first > last:\n            raise ValueError(f"backwards range {part!r}")\n', ""),
      ("repeats kept", [("pages = set()", "pages = []"),
                        ("pages.update(range(first, last + 1))", "pages.extend(range(first, last + 1))")]),
      ("a lone dash selects every page", "if not m or not (m.group(1) or m.group(2)):", "if not m:"),
      ("page 0 accepted", "if not (1 <= first <= total and 1 <= last <= total):",
       "if not (0 <= first <= total and 0 <= last <= total):")],
     examples=True)

code(5, 3, "grids: box blur with edge handling",
     "Write a function `box_blur(grid: list, radius: int) -> list` for a greyscale image stored as a list of rows of "
     "integers from 0 to 255. Each pixel of the result is the mean of all pixels of `grid` whose row index and column "
     "index both differ from its own by at most `radius`; near the edges only the pixels that exist are counted. "
     "Round each mean to the nearest integer, rounding halves up. Return a new grid of the same shape and leave "
     "`grid` unchanged; an empty grid gives an empty list. Raise ValueError when `radius` is negative or when the "
     "rows are not all the same length.",
     r'''
def box_blur(grid, radius):
    if radius < 0:
        raise ValueError("radius must not be negative")
    if any(len(row) != len(grid[0]) for row in grid):
        raise ValueError("rows differ in length")
    h = len(grid)
    w = len(grid[0]) if grid else 0
    out = []
    for r in range(h):
        row = []
        for c in range(w):
            total = count = 0
            for rr in range(max(0, r - radius), min(h, r + radius + 1)):
                for cc in range(max(0, c - radius), min(w, c + radius + 1)):
                    total += grid[rr][cc]
                    count += 1
            row.append((2 * total + count) // (2 * count))
        out.append(row)
    return out
''',
     r'''
assert box_blur([[10, 20], [30, 40]], 0) == [[10, 20], [30, 40]]
assert box_blur([[1, 4]], 1) == [[3, 3]]
assert box_blur([[0, 0, 0], [0, 9, 0], [0, 0, 0]], 1) == [[2, 2, 2], [2, 1, 2], [2, 2, 2]]
assert box_blur([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]], 1) == [[4, 4, 5, 6], [6, 6, 7, 8], [8, 8, 9, 10]]
assert box_blur([[0, 0, 0, 0, 255]], 2) == [[0, 0, 51, 64, 85]]
assert box_blur([[5], [6]], 3) == [[6], [6]]
assert box_blur([], 2) == []
assert box_blur([[7, 7, 7], [7, 7, 7]], 5) == [[7, 7, 7], [7, 7, 7]]
g = [[1, 2], [3, 4]]
assert box_blur(g, 1) == [[3, 3], [3, 3]] and g == [[1, 2], [3, 4]]
same = box_blur(g, 0)
same[0][0] = 99
assert g == [[1, 2], [3, 4]]
assert raises(ValueError, box_blur, [[1, 2], [3]], 1)
assert raises(ValueError, box_blur, [[1]], -1)
''',
     [("Python's round, which sends halves to even",
       "            row.append((2 * total + count) // (2 * count))", "            row.append(round(total / count))"),
      ("mean truncated", "            row.append((2 * total + count) // (2 * count))", "            row.append(total // count)"),
      ("window one row short", "min(h, r + radius + 1)", "min(h, r + radius)"),
      ("divides by the full window size at the edges",
       "            row.append((2 * total + count) // (2 * count))",
       "            count = (2 * radius + 1) ** 2\n            row.append((2 * total + count) // (2 * count))"),
      ("radius 0 returns the input grid itself",
       '        raise ValueError("radius must not be negative")\n',
       '        raise ValueError("radius must not be negative")\n    if radius == 0:\n        return grid\n'),
      ("ragged rows not rejected",
       '    if any(len(row) != len(grid[0]) for row in grid):\n        raise ValueError("rows differ in length")\n', "")])

code(6, 2, "validation: user-name rules",
     "Write a function `valid_handle(name: str) -> bool` that checks a user name for a chat service. A valid name is "
     "3 to 20 characters long, starts with an ASCII letter, and contains only ASCII letters, ASCII digits, "
     "underscores and dots. It must not end with an underscore or a dot, and must not have two of those separators "
     "(underscore or dot, in any combination) next to each other. Finally, the names admin, root, support and "
     "system are reserved in any mix of upper and lower case. Return True for a valid name and False otherwise.",
     r'''
import string

_ALLOWED = set(string.ascii_letters + string.digits + "_.")
_RESERVED = {"admin", "root", "support", "system"}


def valid_handle(name):
    if not 3 <= len(name) <= 20:
        return False
    if name[0] not in string.ascii_letters:
        return False
    if any(c not in _ALLOWED for c in name):
        return False
    if name[-1] in "_.":
        return False
    for a, b in zip(name, name[1:]):
        if a in "_." and b in "_.":
            return False
    return name.lower() not in _RESERVED
''',
     r'''
assert valid_handle("ada") is True
assert valid_handle("Grace.Hopper_1906") is True
assert valid_handle("ab") is False
assert valid_handle("a" * 20) is True and valid_handle("a" * 21) is False
assert valid_handle("9lives") is False and valid_handle("_hidden") is False
assert valid_handle("jo_") is False and valid_handle("jo.") is False
assert valid_handle("a.b_c") is True
assert valid_handle("a..b") is False and valid_handle("a._b") is False and valid_handle("a__b") is False
assert valid_handle("Admin") is False and valid_handle("ROOT") is False and valid_handle("administrator") is True
assert valid_handle("jos\u00e9") is False
assert valid_handle("x\u00b2y") is False
assert valid_handle("hi there") is False and valid_handle("dash-y") is False
''',
     [("length limit off by one", "if not 3 <= len(name) <= 20:", "if not 3 <= len(name) < 20:"),
      ("any Unicode letter or digit accepted", "if any(c not in _ALLOWED for c in name):",
       'if any(not (c.isalnum() or c in "_.") for c in name):'),
      ("only identical separators rejected", 'if a in "_." and b in "_.":', 'if a in "_." and a == b:'),
      ("reserved names checked case-sensitively", "return name.lower() not in _RESERVED", "return name not in _RESERVED"),
      ("reserved names matched as prefixes", "return name.lower() not in _RESERVED",
       "return not any(name.lower().startswith(r) for r in _RESERVED)"),
      ("trailing underscore accepted", 'if name[-1] in "_.":', 'if name[-1] == ".":')])

code(7, 3, "graphs: topological build order",
     "Write a function `build_order(deps: dict) -> list` that orders packages for building. `deps` maps a package "
     "name to the list of packages it depends on; a dependency that is not itself a key is a package with no "
     "dependencies. Return every package, keys and dependencies alike, exactly once, each one after all of its "
     "dependencies. Whenever more than one package could come next, take the one that comes first in alphabetical "
     "order. Raise ValueError when the dependencies form a cycle, which includes a package that depends on itself. "
     "Do not modify `deps`.",
     r'''
import heapq


def build_order(deps):
    nodes = set(deps)
    for ds in deps.values():
        nodes.update(ds)
    waiting = {n: set() for n in nodes}
    users = {n: [] for n in nodes}
    for pkg, ds in deps.items():
        for d in ds:
            if d not in waiting[pkg]:
                waiting[pkg].add(d)
                users[d].append(pkg)
    ready = [n for n in nodes if not waiting[n]]
    heapq.heapify(ready)
    order = []
    while ready:
        n = heapq.heappop(ready)
        order.append(n)
        for u in users[n]:
            waiting[u].discard(n)
            if not waiting[u]:
                heapq.heappush(ready, u)
    if len(order) != len(nodes):
        raise ValueError("the dependencies contain a cycle")
    return order
''',
     r'''
assert build_order({}) == []
assert build_order({"app": ["lib", "log"], "lib": ["core"], "log": ["core"]}) == ["core", "lib", "log", "app"]
assert build_order({"b": [], "a": [], "c": []}) == ["a", "b", "c"]
assert build_order({"z": ["y"], "y": [], "a": ["z"]}) == ["y", "z", "a"]
assert build_order({"b": [], "c": ["b"], "a": ["b"]}) == ["b", "a", "c"]
assert build_order({"web": ["api", "ui"], "api": ["db"], "ui": [], "db": []}) == ["db", "api", "ui", "web"]
assert build_order({"a": ["x"]}) == ["x", "a"]
assert build_order({"a": ["b", "b"], "b": []}) == ["b", "a"]
assert raises(ValueError, build_order, {"a": ["b"], "b": ["a"]})
assert raises(ValueError, build_order, {"a": ["a"]})
assert raises(ValueError, build_order, {"a": [], "b": ["c"], "c": ["d"], "d": ["b"]})
d = {"a": ["b"], "b": []}
build_order(d)
assert d == {"a": ["b"], "b": []}
''',
     [("ties broken by arrival order, not alphabetically",
       [("heapq.heapify(ready)", "ready.sort()"), ("n = heapq.heappop(ready)", "n = ready.pop(0)"),
        ("heapq.heappush(ready, u)", "ready.append(u)")]),
      ("a package that depends on itself is ignored", "if d not in waiting[pkg]:", "if d != pkg and d not in waiting[pkg]:"),
      ("a repeated dependency is counted twice", "if d not in waiting[pkg]:", "if True:"),
      ("a cycle gives a partial order instead of an error",
       '    if len(order) != len(nodes):\n        raise ValueError("the dependencies contain a cycle")\n', ""),
      ("packages released level by level",
       "    while ready:\n        n = heapq.heappop(ready)\n        order.append(n)\n        for u in users[n]:\n"
       "            waiting[u].discard(n)\n            if not waiting[u]:\n                heapq.heappush(ready, u)\n",
       "    while ready:\n        level = sorted(ready)\n        ready = []\n        for n in level:\n"
       "            order.append(n)\n            for u in users[n]:\n                waiting[u].discard(n)\n"
       "                if not waiting[u]:\n                    ready.append(u)\n")])

code(8, 2, "graphs: connected components",
     "Write a function `friend_groups(people: list, links: list) -> list`. `people` is a list of names and `links` is "
     "a list of `(a, b)` pairs, each saying that `a` and `b` know each other. Two people belong to the same group when "
     "a chain of links connects them. Return the groups as lists of names in alphabetical order, and order the groups "
     "by their first name; a person with no links is a group alone. A name that appears more than once in `people` "
     "is still one person. Raise ValueError when a link names someone who is not in `people`.",
     r'''
def friend_groups(people, links):
    parent = {p: p for p in people}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b in links:
        if a not in parent or b not in parent:
            raise ValueError(f"unknown name in link {(a, b)!r}")
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb
    groups = {}
    for p in parent:
        groups.setdefault(find(p), []).append(p)
    return sorted(sorted(g) for g in groups.values())
''',
     r'''
assert friend_groups(["ann", "bob", "cy", "dee"], [("ann", "cy")]) == [["ann", "cy"], ["bob"], ["dee"]]
assert friend_groups([], []) == []
assert friend_groups(["x"], []) == [["x"]]
assert friend_groups(["a", "b", "c", "d", "e"], [("a", "b"), ("d", "e"), ("b", "c")]) == [["a", "b", "c"], ["d", "e"]]
assert friend_groups(["e", "d", "c", "b", "a"], [("e", "a"), ("c", "b")]) == [["a", "e"], ["b", "c"], ["d"]]
assert friend_groups(["a", "b", "c"], [("a", "b"), ("c", "b")]) == [["a", "b", "c"]]
assert friend_groups(["a", "b", "c", "d"], [("a", "b"), ("c", "d"), ("b", "c")]) == [["a", "b", "c", "d"]]
assert friend_groups(["m", "n"], [("m", "m")]) == [["m"], ["n"]]
assert friend_groups(["p", "q", "p"], [("p", "q"), ("q", "p")]) == [["p", "q"]]
assert friend_groups(["zed", "amy", "kim"], [("zed", "amy")]) == [["amy", "zed"], ["kim"]]
assert raises(ValueError, friend_groups, ["a"], [("a", "z")])
assert raises(ValueError, friend_groups, ["a", "b"], [("q", "b")])
''',
     [("a link moves one person instead of joining two groups",
       "        ra, rb = find(a), find(b)\n        if ra != rb:\n            parent[ra] = rb\n", "        parent[b] = find(a)\n"),
      ("groups left in discovery order", "    return sorted(sorted(g) for g in groups.values())",
       "    return [sorted(g) for g in groups.values()]"),
      ("people without links left out", "    for p in parent:\n", "    for p in {x for link in links for x in link}:\n"),
      ("unknown names added instead of rejected", '            raise ValueError(f"unknown name in link {(a, b)!r}")',
       "            parent.setdefault(a, a)\n            parent.setdefault(b, b)")])

code(9, 3, "graphs: grid BFS with diagonal moves",
     "Write a function `fewest_moves(grid: list) -> int` for a map given as a list of strings of equal length, where "
     "`#` is a wall, `.` is open floor, `S` is the start and `G` is the goal; `S` and `G` are open floor too. A move "
     "goes from a cell to one of its eight neighbours, but never off the map or into a wall. A diagonal move, say "
     "from row `r`, column `c` to row `r + 1`, column `c + 1`, is allowed only when neither of the two cells it passes "
     "between, here `(r, c + 1)` and `(r + 1, c)`, is a wall. Return the smallest number of moves from `S` to `G`, "
     "or -1 when `G` cannot be reached. Raise ValueError unless the map contains exactly one `S` and exactly one `G`.",
     r'''
from collections import deque


def fewest_moves(grid):
    starts = [(r, c) for r, row in enumerate(grid) for c, ch in enumerate(row) if ch == "S"]
    goals = [(r, c) for r, row in enumerate(grid) for c, ch in enumerate(row) if ch == "G"]
    if len(starts) != 1 or len(goals) != 1:
        raise ValueError("the map needs exactly one S and one G")
    h, w = len(grid), len(grid[0])

    def open_(r, c):
        return 0 <= r < h and 0 <= c < w and grid[r][c] != "#"

    dist = {starts[0]: 0}
    queue = deque([starts[0]])
    while queue:
        r, c = queue.popleft()
        if (r, c) == goals[0]:
            return dist[(r, c)]
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if (dr or dc) and open_(r + dr, c + dc) and (not (dr and dc) or (open_(r + dr, c) and open_(r, c + dc))):
                    nxt = (r + dr, c + dc)
                    if nxt not in dist:
                        dist[nxt] = dist[(r, c)] + 1
                        queue.append(nxt)
    return -1
''',
     r'''
assert fewest_moves(["S.G"]) == 2
assert fewest_moves(["GS"]) == 1
assert fewest_moves(["S#G"]) == -1
assert fewest_moves(["S..", "...", "..G"]) == 2
assert fewest_moves(["S.", ".G"]) == 1
assert fewest_moves(["S#", ".G"]) == 2
assert fewest_moves(["S#", "#G"]) == -1
assert fewest_moves(["S#G", "...", "###"]) == 4
assert fewest_moves(["S..#", "##.#", "G..."]) == 6
assert fewest_moves(["S.#..", "..#.G", "..#.."]) == -1
assert all(raises(ValueError, fewest_moves, g) for g in [["..G"], ["S.."], ["SGG"], ["SG", "S."], ["..."]])
''',
     [("corners may be cut", "(not (dr and dc) or (open_(r + dr, c) and open_(r, c + dc)))", "True"),
      ("a diagonal needs only one open side", "(open_(r + dr, c) and open_(r, c + dc))", "(open_(r + dr, c) or open_(r, c + dc))"),
      ("only four directions", "if (dr or dc) and", "if (dr or dc) and not (dr and dc) and"),
      ("a second goal is not an error", "if len(starts) != 1 or len(goals) != 1:", "if not starts or not goals:"),
      ("counts cells on the path instead of moves", "            return dist[(r, c)]\n", "            return dist[(r, c)] + 1\n")])

code(10, 2, "dates: adding calendar months",
     "Write a function `add_months(day: str, months: int) -> str`. `day` is a date written `YYYY-MM-DD`; return the "
     "date `months` calendar months later, or earlier when `months` is negative, in the same form. When the day of "
     "the month does not exist in the resulting month, use that month's last day instead: for example, one month "
     "after `\"2024-01-31\"` is `\"2024-02-29\"`, and one month after `\"2023-01-31\"` is `\"2023-02-28\"`. Raise "
     "ValueError when `day` is not a valid date and when the result would fall outside the years 1 to 9999.",
     r'''
import calendar
from datetime import date


def add_months(day, months):
    d = date.fromisoformat(day)
    index = d.year * 12 + (d.month - 1) + months
    year, month0 = divmod(index, 12)
    if not 1 <= year <= 9999:
        raise ValueError("the result is out of range")
    last = calendar.monthrange(year, month0 + 1)[1]
    return date(year, month0 + 1, min(d.day, last)).isoformat()
''',
     r'''
assert add_months("2024-01-31", 1) == "2024-02-29"
assert add_months("2023-01-31", 1) == "2023-02-28"
assert add_months("2024-03-15", 0) == "2024-03-15"
assert add_months("2024-11-30", 3) == "2025-02-28"
assert add_months("2025-03-31", -1) == "2025-02-28"
assert add_months("2025-01-15", -1) == "2024-12-15"
assert add_months("2024-12-31", 1) == "2025-01-31"
assert add_months("2024-02-29", 12) == "2025-02-28"
assert add_months("2024-05-31", -15) == "2023-02-28"
assert add_months("2020-08-31", 25) == "2022-09-30"
assert add_months("2024-07-31", 1) == "2024-08-31"
assert raises(ValueError, add_months, "2023-02-29", 1)
assert raises(ValueError, add_months, "9999-12-01", 1) and raises(ValueError, add_months, "0001-01-01", -1)
''',
     [("day not clamped to the end of the month", "min(d.day, last)", "d.day"),
      ("February always has 28 days", "last = calendar.monthrange(year, month0 + 1)[1]",
       "last = 28 if month0 == 1 else calendar.monthrange(year, month0 + 1)[1]"),
      ("December wraps to month 0",
       "    index = d.year * 12 + (d.month - 1) + months\n    year, month0 = divmod(index, 12)\n",
       "    year = d.year + (d.month + months) // 12\n    month0 = (d.month + months) % 12 - 1\n"),
      ("clamped to the length of the starting month", "last = calendar.monthrange(year, month0 + 1)[1]",
       "last = calendar.monthrange(d.year, d.month)[1]")],
     examples=True)

code(11, 3, "dates: working minutes between two moments",
     "Write a function `working_minutes(start: str, end: str) -> int` that counts working time, in minutes, between "
     "two moments written `YYYY-MM-DD HH:MM`. Working time is Monday to Friday from 09:00 to 12:00 and from 13:00 to "
     "17:00; evenings, nights, the lunch hour and weekends do not count. Count from `start` up to `end`, so two equal "
     "moments give 0. Raise ValueError when `end` is earlier than `start`.",
     r'''
from datetime import datetime, timedelta

_PERIODS = [(9 * 60, 12 * 60), (13 * 60, 17 * 60)]


def working_minutes(start, end):
    a = datetime.strptime(start, "%Y-%m-%d %H:%M")
    b = datetime.strptime(end, "%Y-%m-%d %H:%M")
    if b < a:
        raise ValueError("end is before start")
    total = 0
    day = a.date()
    while day <= b.date():
        if day.weekday() < 5:
            midnight = datetime(day.year, day.month, day.day)
            for p0, p1 in _PERIODS:
                lo = max(a, midnight + timedelta(minutes=p0))
                hi = min(b, midnight + timedelta(minutes=p1))
                if hi > lo:
                    total += int((hi - lo).total_seconds()) // 60
        day += timedelta(days=1)
    return total
''',
     r'''
assert working_minutes("2024-03-04 09:00", "2024-03-04 17:00") == 420
assert working_minutes("2024-03-04 10:30", "2024-03-04 11:15") == 45
assert working_minutes("2024-03-04 11:30", "2024-03-04 13:30") == 60
assert working_minutes("2024-03-04 12:10", "2024-03-04 12:50") == 0
assert working_minutes("2024-03-04 07:00", "2024-03-04 09:30") == 30
assert working_minutes("2024-03-04 16:00", "2024-03-05 10:00") == 120
assert working_minutes("2024-03-01 16:30", "2024-03-04 09:30") == 60
assert working_minutes("2024-03-02 08:00", "2024-03-03 20:00") == 0
assert working_minutes("2024-03-04 09:00", "2024-03-11 09:00") == 5 * 420
assert working_minutes("2024-03-04 10:00", "2024-03-04 10:00") == 0
assert working_minutes("2024-03-04 18:00", "2024-03-05 08:00") == 0
assert working_minutes("2024-02-28 16:00", "2024-03-01 10:00") == 60 + 420 + 60
assert raises(ValueError, working_minutes, "2024-03-04 10:00", "2024-03-04 09:59")
''',
     [("no lunch break", "_PERIODS = [(9 * 60, 12 * 60), (13 * 60, 17 * 60)]", "_PERIODS = [(9 * 60, 17 * 60)]"),
      ("Saturday counted as a working day", "if day.weekday() < 5:", "if day.weekday() < 6:"),
      ("the last day is never counted", "while day <= b.date():", "while day < b.date():"),
      ("a reversed range gives 0 instead of an error", '    if b < a:\n        raise ValueError("end is before start")\n', ""),
      ("whole hours only", "total += int((hi - lo).total_seconds()) // 60",
       "total += int((hi - lo).total_seconds()) // 3600 * 60"),
      ("ISO weekday numbers used as if Monday were 0", "if day.weekday() < 5:", "if day.isoweekday() < 5:")])

code(12, 2, "number formatting: base conversion",
     "Write a function `convert_base(digits: str, from_base: int, to_base: int) -> str` that rewrites a whole number "
     "from one base to another. Bases run from 2 to 36 and use the digits 0 to 9 followed by the letters a to z; the "
     "input may use upper or lower case letters, and the output uses lower case. The input may start with a minus "
     "sign. Leading zeros are allowed in the input, but the output has none, and zero is written `\"0\"`, never "
     "`\"-0\"`. For example, `convert_base(\"ff\", 16, 2)` returns `\"11111111\"` and `convert_base(\"-Z\", 36, 10)` "
     "returns `\"-35\"`. Raise ValueError when a base is outside 2 to 36, when the input has no digits, and when the "
     "input contains any character other than an optional leading minus sign and digits valid in `from_base`.",
     r'''
_DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"


def convert_base(digits, from_base, to_base):
    if not (2 <= from_base <= 36 and 2 <= to_base <= 36):
        raise ValueError("base must be between 2 and 36")
    s = digits.lower()
    negative = s.startswith("-")
    if negative:
        s = s[1:]
    if not s:
        raise ValueError("no digits")
    value = 0
    for ch in s:
        d = _DIGITS.find(ch)
        if d < 0 or d >= from_base:
            raise ValueError(f"{ch!r} is not a base-{from_base} digit")
        value = value * from_base + d
    if value == 0:
        return "0"
    out = []
    while value:
        value, d = divmod(value, to_base)
        out.append(_DIGITS[d])
    return ("-" if negative else "") + "".join(reversed(out))
''',
     r'''
assert convert_base("ff", 16, 2) == "11111111"
assert convert_base("-Z", 36, 10) == "-35"
assert convert_base("0", 10, 2) == "0"
assert convert_base("-000", 8, 16) == "0"
assert convert_base("0017", 10, 16) == "11"
assert convert_base("255", 10, 16) == "ff"
assert convert_base("zz", 36, 36) == "zz"
assert convert_base("101", 2, 36) == "5"
assert convert_base("123456789", 10, 36) == "21i3v9"
assert raises(ValueError, convert_base, "12", 10, 37) and raises(ValueError, convert_base, "12", 1, 10)
assert raises(ValueError, convert_base, "178", 8, 10)
assert all(raises(ValueError, convert_base, s, 10, 2) for s in ["", "-", "1_0", " 7", "+5", "1.5", "--1"])
''',
     [("int() used to parse, which accepts underscores, spaces and plus signs",
       '    value = 0\n    for ch in s:\n        d = _DIGITS.find(ch)\n        if d < 0 or d >= from_base:\n'
       '            raise ValueError(f"{ch!r} is not a base-{from_base} digit")\n        value = value * from_base + d\n',
       "    value = int(s, from_base)\n"),
      ("negative zero kept", '    if value == 0:\n        return "0"\n', '    if value == 0:\n        return ("-" if negative else "") + "0"\n'),
      ("upper-case output", "out.append(_DIGITS[d])", "out.append(_DIGITS[d].upper())"),
      ("a digit equal to the base accepted", "if d < 0 or d >= from_base:", "if d < 0 or d > from_base:"),
      ("bases not checked", '    if not (2 <= from_base <= 36 and 2 <= to_base <= 36):\n        raise ValueError("base must be between 2 and 36")\n', "")],
     examples=True)

code(13, 3, "number formatting: compact counts",
     "Write a function `compact_count(n: int) -> str` that shortens a count for display, as social apps do. A count "
     "below 1000 is written in full. A larger count is divided by a thousand, a million or a billion, whichever is "
     "the largest that leaves a quotient of at least 1, and written with the suffix `K`, `M` or `B`. The quotient is "
     "cut, never rounded: to one decimal place when it is below 10 and to a whole number from 10 up, and a decimal "
     "`.0` is dropped. For example, 1250 is `\"1.2K\"`, 999999 is `\"999K\"` and 10500000 is `\"10M\"`. Counts of a "
     "trillion and more still use `B`. A negative count is written like its absolute value with a minus sign in front.",
     r'''
def compact_count(n):
    if n < 0:
        return "-" + compact_count(-n)
    if n < 1000:
        return str(n)
    for unit, suffix in ((10 ** 9, "B"), (10 ** 6, "M"), (10 ** 3, "K")):
        if n >= unit:
            break
    tenths = n * 10 // unit
    if tenths < 100:
        whole, frac = divmod(tenths, 10)
        return f"{whole}.{frac}{suffix}" if frac else f"{whole}{suffix}"
    return f"{n // unit}{suffix}"
''',
     r'''
assert compact_count(0) == "0"
assert compact_count(999) == "999"
assert compact_count(1000) == "1K"
assert compact_count(1250) == "1.2K"
assert compact_count(1999) == "1.9K"
assert compact_count(1050) == "1K"
assert compact_count(9999) == "9.9K"
assert compact_count(10500) == "10K"
assert compact_count(999999) == "999K"
assert compact_count(1000000) == "1M"
assert compact_count(10500000) == "10M"
assert compact_count(2500000000) == "2.5B"
assert compact_count(1234000000000) == "1234B"
assert compact_count(-1250) == "-1.2K" and compact_count(-7) == "-7"
assert compact_count(2300) == "2.3K" and compact_count(4100000) == "4.1M"
''',
     [("rounds instead of cutting", "tenths = n * 10 // unit", "tenths = (n * 10 + unit // 2) // unit"),
      ("keeps a trailing .0", 'return f"{whole}.{frac}{suffix}" if frac else f"{whole}{suffix}"', 'return f"{whole}.{frac}{suffix}"'),
      ("one decimal kept up to 100", "if tenths < 100:", "if tenths < 1000:"),
      ("moves to the next unit only above it", "if n >= unit:", "if n > unit:"),
      ("negative counts written in full", '    if n < 0:\n        return "-" + compact_count(-n)\n', ""),
      ("whole-number quotient rounded", 'return f"{n // unit}{suffix}"', 'return f"{round(n / unit)}{suffix}"')],
     examples=True)

code(14, 2, "fractions: mixed numbers",
     "Write a function `to_mixed(numerator: int, denominator: int) -> str` that writes the fraction "
     "`numerator / denominator` in lowest terms as a mixed number. A whole number is written as just its digits; a "
     "value between 0 and 1 as `p/q`; any other value as its whole part, one space and the remaining proper fraction "
     "`p/q`. A negative value gets one minus sign at the very front, whichever argument carries the sign, and zero is "
     "`\"0\"`. Raise ZeroDivisionError when `denominator` is 0.",
     r'''
from math import gcd


def to_mixed(numerator, denominator):
    if denominator == 0:
        raise ZeroDivisionError("denominator is zero")
    sign = "-" if (numerator < 0) != (denominator < 0) and numerator != 0 else ""
    n, d = abs(numerator), abs(denominator)
    g = gcd(n, d)
    n, d = n // g, d // g
    whole, rest = divmod(n, d)
    if rest == 0:
        return f"{sign}{whole}"
    if whole == 0:
        return f"{sign}{rest}/{d}"
    return f"{sign}{whole} {rest}/{d}"
''',
     r'''
assert to_mixed(7, 3) == "2 1/3"
assert to_mixed(6, 3) == "2"
assert to_mixed(2, 4) == "1/2"
assert to_mixed(-7, 3) == "-2 1/3"
assert to_mixed(7, -3) == "-2 1/3"
assert to_mixed(-7, -3) == "2 1/3"
assert to_mixed(-1, 2) == "-1/2"
assert to_mixed(0, -5) == "0"
assert to_mixed(10, 4) == "2 1/2"
assert to_mixed(-12, 4) == "-3"
assert to_mixed(1, 1) == "1" and to_mixed(5, 1) == "5"
assert to_mixed(14, 21) == "2/3"
assert raises(ZeroDivisionError, to_mixed, 3, 0)
''',
     [("sign taken from the numerator only",
       'sign = "-" if (numerator < 0) != (denominator < 0) and numerator != 0 else ""', 'sign = "-" if numerator < 0 else ""'),
      ("not reduced to lowest terms", "    g = gcd(n, d)\n    n, d = n // g, d // g\n", ""),
      ("zero gets a minus sign", " and numerator != 0", ""),
      ("a whole part of 0 is written out", '    if whole == 0:\n        return f"{sign}{rest}/{d}"\n', ""),
      ("ValueError instead of ZeroDivisionError", 'raise ZeroDivisionError("denominator is zero")', 'raise ValueError("denominator is zero")')])

code(15, 3, "rounding: splitting money by weights",
     "Write a function `split_amount(total: int, weights: list) -> list` that splits an amount of money, given in "
     "cents, into parts proportional to the integer `weights`, so that the parts add up to exactly `total`. Each part "
     "starts as its exact share rounded down. The cents still missing are then given out one at a time, to the parts "
     "whose exact shares lost the most in rounding down; between equal losses the earlier part comes first. For "
     "example, splitting 100 cents by the weights `[1, 1, 1]` gives `[34, 33, 33]`, and 10 cents by `[3, 1]` gives "
     "`[8, 2]`. Raise ValueError when `total` is negative, when `weights` is empty, when any weight is negative, and "
     "when all weights are 0.",
     r'''
def split_amount(total, weights):
    if total < 0:
        raise ValueError("total must not be negative")
    if not weights or any(w < 0 for w in weights):
        raise ValueError("weights must be non-empty and non-negative")
    s = sum(weights)
    if s == 0:
        raise ValueError("all weights are zero")
    parts = [total * w // s for w in weights]
    remainders = [total * w % s for w in weights]
    missing = total - sum(parts)
    order = sorted(range(len(weights)), key=lambda i: (-remainders[i], i))
    for i in order[:missing]:
        parts[i] += 1
    return parts
''',
     r'''
assert split_amount(100, [1, 1, 1]) == [34, 33, 33]
assert split_amount(10, [3, 1]) == [8, 2]
assert split_amount(0, [2, 5]) == [0, 0]
assert split_amount(7, [0, 1, 0]) == [0, 7, 0]
assert split_amount(100, [1, 2, 3, 4]) == [10, 20, 30, 40]
assert split_amount(5, [1, 1, 1, 1, 1, 1]) == [1, 1, 1, 1, 1, 0]
assert split_amount(101, [1, 1, 2]) == [25, 25, 51]
assert split_amount(1000, [1, 3, 3]) == [143, 429, 428]
assert split_amount(2, [5, 0, 5]) == [1, 0, 1]
assert sum(split_amount(99999, [7, 11, 13, 17])) == 99999
assert split_amount(1, [2, 3]) == [0, 1]
assert all(raises(ValueError, split_amount, t, w) for t, w in [(-1, [1]), (5, []), (5, [1, -1]), (5, [0, 0])])
''',
     [("missing cents go to the earliest parts",
       "order = sorted(range(len(weights)), key=lambda i: (-remainders[i], i))", "order = list(range(len(weights)))"),
      ("missing cents all go to the last part", "    for i in order[:missing]:\n        parts[i] += 1\n", "    parts[-1] += missing\n"),
      ("ties go to the later part", "key=lambda i: (-remainders[i], i)", "key=lambda i: (-remainders[i], -i)"),
      ("shares rounded to nearest instead of down", "parts = [total * w // s for w in weights]",
       "parts = [round(total * w / s) for w in weights]"),
      ("all-zero weights divide by zero", '    if s == 0:\n        raise ValueError("all weights are zero")\n', ""),
      ("negative total accepted", '    if total < 0:\n        raise ValueError("total must not be negative")\n', "")],
     examples=True)

code(16, 2, "nested data: path lookup",
     "Write a function `get_path(data, path: str, default=None)` that looks up a value in nested dicts and lists, "
     "such as parsed JSON. A path is made of steps joined by dots; a step is a key, optionally followed by one or "
     "more list indexes in square brackets, and the first step may also be indexes alone. For example, "
     "`get_path(cfg, \"servers[1].ports[0]\")` returns `cfg[\"servers\"][1][\"ports\"][0]`. Keys are any text without "
     "dots or brackets, and indexes are non-negative whole numbers. Return `default` when a key is missing, when an "
     "index is out of range, and when a step meets a value of the wrong type: a key applied to something that is not "
     "a dict, or an index applied to something that is not a list. A value that is present is returned even when it "
     "is None. An empty path returns `data` itself. Raise ValueError when the path does not follow this form, which "
     "includes an empty step, a bracket that is not closed and an index that is not a non-negative whole number.",
     r'''
import re

_STEP = re.compile(r"([^.\[\]]+)?((?:\[\d+\])*)")


def get_path(data, path, default=None):
    if path == "":
        return data
    keys = []
    for n, step in enumerate(path.split(".")):
        m = _STEP.fullmatch(step)
        if not step or not m or (n > 0 and m.group(1) is None):
            raise ValueError(f"malformed path: {path!r}")
        if m.group(1) is not None:
            keys.append(m.group(1))
        keys.extend(int(i) for i in re.findall(r"\d+", m.group(2)))
    current = data
    for key in keys:
        if isinstance(key, str):
            if not isinstance(current, dict) or key not in current:
                return default
        elif not isinstance(current, list) or key >= len(current):
            return default
        current = current[key]
    return current
''',
     r'''
cfg = {"servers": [{"host": "a", "ports": [80, 443]}, {"host": "b", "ports": [8080]}], "name": "prod",
       "grid": [[1, 2], [3, 4]], "0": "zero", "none": None}
assert get_path(cfg, "servers[1].ports[0]") == 8080
assert get_path(cfg, "name") == "prod"
assert get_path(cfg, "grid[1][0]") == 3
assert get_path(cfg, "") is cfg
assert get_path(cfg, "servers[2].host") is None
assert get_path(cfg, "servers[0].missing", "?") == "?"
assert get_path(cfg, "name.length", 0) == 0
assert get_path(cfg, "servers.host", "no") == "no"
assert get_path(cfg, "name[0]", "no") == "no"
assert get_path(cfg, "0") == "zero"
assert get_path([{"name": "x"}, {"name": "y"}], "[1].name") == "y"
assert get_path(cfg, "none", "d") is None
assert all(raises(ValueError, get_path, cfg, p) for p in ["a..b", "a[", "a[x]", "a[-1]", "name.", ".name", "a.[0]", "a[1]b", "a]"])
''',
     [("an index works on any sized value, strings included",
       "elif not isinstance(current, list) or key >= len(current):",
       'elif not hasattr(current, "__len__") or key >= len(current):'),
      ("a stored None is replaced by the default", "    return current\n", "    return default if current is None else current\n"),
      ("empty steps skipped", 'for n, step in enumerate(path.split(".")):', 'for n, step in enumerate(s for s in path.split(".") if s):'),
      ("an index past the end raises IndexError", "key >= len(current)", "key > len(current)"),
      ("a missing key gives None instead of the default",
       "            if not isinstance(current, dict) or key not in current:\n                return default\n",
       "            if not isinstance(current, dict):\n                return default\n"
       "            if key not in current:\n                return None\n")],
     examples=True)

code(17, 3, "nested data: deep merge without aliasing",
     "Write a function `deep_merge(base: dict, override: dict) -> dict` that combines two configuration dicts into a "
     "new dict. Start from the entries of `base`, then apply each entry of `override` in turn: a value of `None` "
     "removes the key from the result, whether or not it was there; a dict value is merged by these same rules with "
     "the value `base` has under that key when that is a dict, and with an empty dict otherwise; any other value, "
     "lists included, replaces whatever was there. Neither argument may be modified, and the result must share no "
     "dict or list with them, so that changing the result later never changes `base` or `override`.",
     r'''
import copy


def deep_merge(base, override):
    result = copy.deepcopy(base)
    for key, value in override.items():
        if value is None:
            result.pop(key, None)
        elif isinstance(value, dict):
            inner = result.get(key)
            result[key] = deep_merge(inner if isinstance(inner, dict) else {}, value)
        else:
            result[key] = copy.deepcopy(value)
    return result
''',
     r'''
base = {"db": {"host": "localhost", "port": 5432, "opts": {"ssl": False}}, "tags": ["a"], "debug": False}
over = {"db": {"port": 6543, "opts": {"timeout": 5}}, "tags": ["b"], "debug": None}
m = deep_merge(base, over)
assert m == {"db": {"host": "localhost", "port": 6543, "opts": {"ssl": False, "timeout": 5}}, "tags": ["b"]}
assert base == {"db": {"host": "localhost", "port": 5432, "opts": {"ssl": False}}, "tags": ["a"], "debug": False}
assert over == {"db": {"port": 6543, "opts": {"timeout": 5}}, "tags": ["b"], "debug": None}
m["db"]["opts"]["ssl"] = True
m["tags"].append("c")
assert base["db"]["opts"]["ssl"] is False and over["tags"] == ["b"]
src = {"keep": {"x": [1]}}
k = deep_merge(src, {})
k["keep"]["x"].append(2)
assert src == {"keep": {"x": [1]}}
o = {"new": {"list": [1]}}
r = deep_merge({}, o)
r["new"]["list"].append(9)
assert o == {"new": {"list": [1]}}
assert deep_merge({}, {"a": None}) == {}
assert deep_merge({"a": 1}, {"a": {"b": 2, "c": None}}) == {"a": {"b": 2}}
assert deep_merge({"a": {"b": 1}}, {"a": 5}) == {"a": 5}
assert deep_merge({"a": {"b": 1, "c": 2}}, {"a": {"c": None}}) == {"a": {"b": 1}}
assert deep_merge({"a": [1, 2]}, {"a": [3]}) == {"a": [3]}
assert deep_merge({"a": 0, "b": ""}, {"a": False}) == {"a": False, "b": ""}
assert deep_merge({"a": 1}, {"b": {}}) == {"a": 1, "b": {}}
''',
     [("shallow copy of base", "    result = copy.deepcopy(base)\n", "    result = dict(base)\n"),
      ("None stored instead of removing the key",
       "        if value is None:\n            result.pop(key, None)\n        elif isinstance(value, dict):",
       "        if isinstance(value, dict):"),
      ("a dict in override replaces instead of merging",
       "            result[key] = deep_merge(inner if isinstance(inner, dict) else {}, value)",
       "            result[key] = copy.deepcopy(value)"),
      ("None kept inside a dict that has nothing to merge with",
       "deep_merge(inner if isinstance(inner, dict) else {}, value)",
       "deep_merge(inner, value) if isinstance(inner, dict) else copy.deepcopy(value)"),
      ("override values stored without copying", "            result[key] = copy.deepcopy(value)\n", "            result[key] = value\n"),
      ("falsy values treated as None", "        if value is None:", "        if not value:")])

code(18, 3, "stateful class: size-bounded LRU cache",
     "Write a class `SizedCache`, a cache with a budget on the total size of its entries that evicts the least "
     "recently used entries. `SizedCache(capacity: int)` makes an empty cache. `put(key, value, size: int)` stores "
     "`value` under `key` with the given size, replacing the value and size if the key is already present; then, "
     "while the total size of all entries is greater than `capacity`, it removes the least recently used entry. "
     "`get(key, default=None)` returns the value stored under `key`, or `default` when there is none. Both `put` and "
     "a successful `get` count as a use of the key. `keys()` returns the keys as a list from least to most recently "
     "used, `len(cache)` is the number of entries and the attribute `used` is their total size. Raise ValueError "
     "from the constructor when `capacity` is less than 1, and from `put` when `size` is less than 1 or greater than "
     "`capacity`; a `put` that raises leaves the cache unchanged.",
     r'''
from collections import OrderedDict


class SizedCache:
    def __init__(self, capacity):
        if capacity < 1:
            raise ValueError("capacity must be at least 1")
        self.capacity = capacity
        self.used = 0
        self._items = OrderedDict()

    def put(self, key, value, size):
        if size < 1 or size > self.capacity:
            raise ValueError("size must be between 1 and the capacity")
        if key in self._items:
            self.used -= self._items.pop(key)[1]
        self._items[key] = (value, size)
        self.used += size
        while self.used > self.capacity:
            _, (_, old_size) = self._items.popitem(last=False)
            self.used -= old_size

    def get(self, key, default=None):
        if key not in self._items:
            return default
        self._items.move_to_end(key)
        return self._items[key][0]

    def keys(self):
        return list(self._items)

    def __len__(self):
        return len(self._items)
''',
     r'''
c = SizedCache(10)
c.put("a", 1, 4)
c.put("b", 2, 4)
assert c.get("a") == 1
c.put("c", 3, 4)
assert c.keys() == ["a", "c"] and c.used == 8 and len(c) == 2
assert c.get("b", "gone") == "gone"
c.put("a", 10, 2)
assert c.keys() == ["c", "a"] and c.used == 6
assert c.get("a") == 10
c.put("d", 4, 9)
assert c.keys() == ["d"] and c.used == 9 and len(c) == 1
assert raises(ValueError, c.put, "e", 5, 11) and raises(ValueError, c.put, "e", 5, 0)
assert raises(ValueError, c.put, "d", 99, 11) and c.get("d") == 4
assert c.keys() == ["d"] and c.used == 9
c2 = SizedCache(5)
c2.put("x", "X", 2)
c2.put("y", "Y", 2)
c2.put("x", "XX", 4)
assert c2.keys() == ["x"] and c2.used == 4 and c2.get("x") == "XX"
c3 = SizedCache(6)
c3.put(1, "one", 3)
c3.put(2, "two", 3)
assert len(c3) == 2 and c3.used == 6
c3.get(1)
c3.put(3, "three", 1)
assert c3.keys() == [1, 3] and c3.get(2) is None
assert raises(ValueError, SizedCache, 0)
''',
     [("get does not refresh recency", "        self._items.move_to_end(key)\n", ""),
      ("evicts the most recently used entry", "popitem(last=False)", "popitem()"),
      ("a replaced key keeps its old size in the total", "            self.used -= self._items.pop(key)[1]\n",
       "            self._items.pop(key)\n"),
      ("evicts at most one entry", "        while self.used > self.capacity:", "        if self.used > self.capacity:"),
      ("a size above the capacity is accepted", "if size < 1 or size > self.capacity:", "if size < 1:"),
      ("evicts when the total only reaches the capacity", "while self.used > self.capacity:", "while self.used >= self.capacity:"),
      ("a replaced key keeps its old place in the recency order", "            self.used -= self._items.pop(key)[1]\n",
       "            self.used -= self._items[key][1]\n")])

code(19, 2, "stateful class: sliding-window rate limiter",
     "Write a class `RateLimiter` that enforces a sliding-window limit. `RateLimiter(limit: int, window: float)` "
     "allows at most `limit` accepted calls within any `window` seconds. `allow(t: float) -> bool` is called with the "
     "current time in seconds. It returns True, and records the call, when fewer than `limit` accepted calls were "
     "made at times greater than `t - window`; otherwise it returns False and records nothing. Times passed to "
     "`allow` never go down: raise ValueError when `t` is smaller than the time of the previous call, accepted or "
     "not. Raise ValueError from the constructor when `limit` is less than 1 or `window` is not positive.",
     r'''
from collections import deque


class RateLimiter:
    def __init__(self, limit, window):
        if limit < 1 or window <= 0:
            raise ValueError("limit must be at least 1 and window positive")
        self.limit = limit
        self.window = window
        self._accepted = deque()
        self._last = None

    def allow(self, t):
        if self._last is not None and t < self._last:
            raise ValueError("time went backwards")
        self._last = t
        while self._accepted and self._accepted[0] <= t - self.window:
            self._accepted.popleft()
        if len(self._accepted) < self.limit:
            self._accepted.append(t)
            return True
        return False
''',
     r'''
r = RateLimiter(3, 10)
assert [r.allow(t) for t in (0, 1, 2, 3)] == [True, True, True, False]
assert r.allow(9.5) is False
assert r.allow(10) is True
assert r.allow(10.5) is False
assert r.allow(11) is True
r2 = RateLimiter(1, 5)
assert r2.allow(100) is True and r2.allow(100) is False and r2.allow(104.5) is False and r2.allow(105) is True
r3 = RateLimiter(2, 10)
assert [r3.allow(t) for t in (0, 5, 6, 9, 10, 14, 15)] == [True, True, False, False, True, False, True]
assert raises(ValueError, r3.allow, 14.5)
assert r3.allow(15) is False
r4 = RateLimiter(1, 10)
assert r4.allow(0) is True and r4.allow(5) is False
assert raises(ValueError, r4.allow, 3)
assert raises(ValueError, RateLimiter, 0, 10) and raises(ValueError, RateLimiter, 1, 0) and raises(ValueError, RateLimiter, 1, -2)
''',
     [("a call exactly one window old still counts", "self._accepted[0] <= t - self.window", "self._accepted[0] < t - self.window"),
      ("rejected calls are recorded too",
       "        if len(self._accepted) < self.limit:\n            self._accepted.append(t)\n            return True\n        return False\n",
       "        self._accepted.append(t)\n        return len(self._accepted) <= self.limit\n"),
      ("one call too many allowed", "if len(self._accepted) < self.limit:", "if len(self._accepted) <= self.limit:"),
      ("time going backwards not detected",
       '        if self._last is not None and t < self._last:\n            raise ValueError("time went backwards")\n', ""),
      ("only accepted calls checked for going backwards",
       [("        self._last = t\n        while", "        while"),
        ("            self._accepted.append(t)\n", "            self._accepted.append(t)\n            self._last = t\n")]),
      ("a zero-length window accepted", "if limit < 1 or window <= 0:", "if limit < 1 or window < 0:")])

code(20, 2, "simulation: lift route",
     "Write a function `elevator_route(start: int, requests: list) -> tuple` for a simple lift. The lift waits at "
     "floor `start`, and `requests` lists the floors people have asked for, all known in advance. The lift first "
     "serves every requested floor at or above `start`, going up, and then every requested floor below `start`, "
     "going down; if no floor at or above `start` was requested it goes straight down. Each floor is visited once "
     "even when it was requested several times, and a request for `start` itself is served first, without moving. "
     "Return a pair: the list of floors in the order they are served, and the total number of floors travelled. For "
     "example, from floor 5 with requests `[8, 2, 6]` the lift serves `[6, 8, 2]` and travels 9 floors.",
     r'''
def elevator_route(start, requests):
    floors = set(requests)
    up = sorted(f for f in floors if f >= start)
    down = sorted((f for f in floors if f < start), reverse=True)
    route = up + down
    travelled = 0
    position = start
    for f in route:
        travelled += abs(f - position)
        position = f
    return route, travelled
''',
     r'''
def route(start, requests):
    floors, travelled = elevator_route(start, requests)
    return list(floors), travelled
assert route(5, [8, 2, 6]) == ([6, 8, 2], 9)
assert route(0, []) == ([], 0)
assert route(3, [3]) == ([3], 0)
assert route(3, [1, 3]) == ([3, 1], 2)
assert route(10, [4, 7, 1]) == ([7, 4, 1], 9)
assert route(2, [5, 5, 3, 5]) == ([3, 5], 3)
assert route(4, [9, 0, 6, 2, 9]) == ([6, 9, 2, 0], 14)
assert route(-2, [-5, 0, -1]) == ([-1, 0, -5], 7)
assert route(1, [1, 1, 0, 2]) == ([1, 2, 0], 3)
assert route(6, [6, 6, 9]) == ([6, 9], 3)
''',
     [("the start floor is served on the way down", [("f >= start", "f > start"), ("f < start", "f <= start")]),
      ("repeated requests visited again", "floors = set(requests)", "floors = list(requests)"),
      ("distance measured from floor 0", "    position = start\n", "    position = 0\n"),
      ("goes down in increasing order", "down = sorted((f for f in floors if f < start), reverse=True)",
       "down = sorted(f for f in floors if f < start)")],
     examples=True)

code(21, 3, "simulation: FIFO stock ledger",
     "Write a function `fifo_cost(events: list) -> tuple` for a stock ledger that uses first-in, first-out costing. "
     "Events are tuples handled in order. `(\"buy\", quantity, unit_cost)` adds `quantity` units bought at "
     "`unit_cost` each as a new lot at the back, except that when the newest lot still in stock has the same unit "
     "cost, the units are added to that lot instead. `(\"sell\", quantity)` takes `quantity` units from the oldest "
     "lots first, removing each lot that is used up. Return a pair: the total cost of all units sold, and the lots "
     "still in stock as a list of `(quantity, unit_cost)` tuples from oldest to newest. Quantities must be positive "
     "integers and unit costs non-negative integers (cents). Raise ValueError when a sale asks for more units than "
     "are in stock, when a quantity or unit cost is invalid, and for an event of any other form.",
     r'''
def fifo_cost(events):
    lots = []  # [quantity, unit_cost], oldest first
    sold = 0
    for event in events:
        if len(event) == 3 and event[0] == "buy":
            _, qty, cost = event
            if not isinstance(qty, int) or qty < 1 or not isinstance(cost, int) or cost < 0:
                raise ValueError(f"bad buy: {event!r}")
            if lots and lots[-1][1] == cost:
                lots[-1][0] += qty
            else:
                lots.append([qty, cost])
        elif len(event) == 2 and event[0] == "sell":
            _, qty = event
            if not isinstance(qty, int) or qty < 1:
                raise ValueError(f"bad sell: {event!r}")
            if qty > sum(q for q, _ in lots):
                raise ValueError("not enough stock")
            while qty:
                take = min(qty, lots[0][0])
                sold += take * lots[0][1]
                lots[0][0] -= take
                qty -= take
                if lots[0][0] == 0:
                    lots.pop(0)
        else:
            raise ValueError(f"unknown event: {event!r}")
    return sold, [tuple(lot) for lot in lots]
''',
     r'''
def run(events):
    cost, lots = fifo_cost(events)
    return cost, [tuple(lot) for lot in lots]
assert run([]) == (0, [])
assert run([("buy", 10, 100), ("sell", 4)]) == (400, [(6, 100)])
assert run([("buy", 5, 100), ("buy", 5, 120), ("sell", 7)]) == (740, [(3, 120)])
assert run([("buy", 5, 100), ("buy", 5, 120), ("sell", 5)]) == (500, [(5, 120)])
assert run([("buy", 2, 50), ("buy", 3, 50), ("sell", 1)]) == (50, [(4, 50)])
assert run([("buy", 2, 50), ("buy", 3, 70), ("buy", 1, 50)]) == (0, [(2, 50), (3, 70), (1, 50)])
assert run([("buy", 4, 10), ("sell", 4), ("buy", 1, 10)]) == (40, [(1, 10)])
assert run([("buy", 3, 0), ("sell", 3)]) == (0, [])
events = [("buy", 1, 5), ("buy", 2, 6), ("buy", 3, 7), ("sell", 4), ("sell", 1)]
assert run(events) == (31, [(1, 7)])
assert events == [("buy", 1, 5), ("buy", 2, 6), ("buy", 3, 7), ("sell", 4), ("sell", 1)]
assert raises(ValueError, fifo_cost, [("buy", 2, 10), ("sell", 3)])
assert raises(ValueError, fifo_cost, [("sell", 1)])
assert all(raises(ValueError, fifo_cost, [e]) for e in [("buy", 0, 10), ("buy", 2, -1), ("sell", 0), ("refund", 1),
                                                        ("buy", 2), ("sell", 1, 5), ("buy", 1.5, 10), ("buy", 1, 2.5)])
''',
     [("last in, first out",
       [("take = min(qty, lots[0][0])", "take = min(qty, lots[-1][0])"), ("sold += take * lots[0][1]", "sold += take * lots[-1][1]"),
        ("lots[0][0] -= take", "lots[-1][0] -= take"),
        ("if lots[0][0] == 0:\n                    lots.pop(0)", "if lots[-1][0] == 0:\n                    lots.pop()")]),
      ("a buy at the same cost always starts a new lot",
       "            if lots and lots[-1][1] == cost:\n                lots[-1][0] += qty\n            else:\n                lots.append([qty, cost])\n",
       "            lots.append([qty, cost])\n"),
      ("merged into any lot with the same cost",
       "            if lots and lots[-1][1] == cost:\n                lots[-1][0] += qty\n",
       "            same = [lot for lot in lots if lot[1] == cost]\n            if same:\n                same[0][0] += qty\n"),
      ("an oversized sale sells what there is",
       [('            if qty > sum(q for q, _ in lots):\n                raise ValueError("not enough stock")\n', ""),
        ("            while qty:\n", "            while qty and lots:\n")]),
      ("a unit cost of 0 rejected", "or cost < 0:", "or cost <= 0:")])

code(22, 2, "text layout: aligning on a separator",
     "Write a function `align_on(lines: list, sep: str) -> list` that lines up a separator across lines of text, the "
     "way code formatters align `=` signs. Every line that contains `sep` is split at the first occurrence of `sep` "
     "into a left part and a right part; spaces are removed from the end of the left part and from the start of the "
     "right part. The line is then rebuilt as the left part padded with spaces to the length of the longest left "
     "part among those lines, one space, `sep`, one space and the right part, and finally any spaces at the end are "
     "removed. Lines without `sep` are returned unchanged and do not count towards the padding. Do not modify "
     "`lines`. Raise ValueError when `sep` is empty.",
     r'''
def align_on(lines, sep):
    if not sep:
        raise ValueError("empty separator")
    split = []
    for line in lines:
        if sep in line:
            left, right = line.split(sep, 1)
            split.append((left.rstrip(" "), right.lstrip(" ")))
        else:
            split.append(None)
    width = max((len(p[0]) for p in split if p), default=0)
    out = []
    for line, p in zip(lines, split):
        if p is None:
            out.append(line)
        else:
            out.append(f"{p[0].ljust(width)} {sep} {p[1]}".rstrip(" "))
    return out
''',
     r'''
assert align_on(["x = 1", "long_name = 2", "y=3"], "=") == ["x" + " " * 9 + "= 1", "long_name = 2", "y" + " " * 9 + "= 3"]
assert align_on([], "=") == []
assert align_on(["no sep here", "a = b"], "=") == ["no sep here", "a = b"]
assert align_on(["a := 1", "bbb:=2", "c : 3"], ":=") == ["a" + " " * 3 + ":= 1", "bbb := 2", "c : 3"]
assert align_on(["key: value: more", "k:v"], ":") == ["key : value: more", "k" + " " * 3 + ": v"]
assert align_on(["  indent = 1", "x = 2"], "=") == ["  indent = 1", "x" + " " * 8 + "= 2"]
assert align_on(["empty =", "a = 1"], "=") == ["empty =", "a" + " " * 5 + "= 1"]
assert align_on(["= start", "ab = c"], "=") == [" " * 3 + "= start", "ab = c"]
assert align_on(["a    =    b"], "=") == ["a = b"]
assert align_on(["only one"], "=") == ["only one"]
assert raises(ValueError, align_on, ["a"], "")
lines = ["b = 2", "aa = 1"]
align_on(lines, "=")
assert lines == ["b = 2", "aa = 1"]
''',
     [("lines without the separator count towards the padding",
       "    width = max((len(p[0]) for p in split if p), default=0)",
       "    width = max((len(p[0]) if p else len(line) for p, line in zip(split, lines)), default=0)"),
      ("split at the last occurrence", "line.split(sep, 1)", "line.rsplit(sep, 1)"),
      ("trailing space kept when the right part is empty",
       'out.append(f"{p[0].ljust(width)} {sep} {p[1]}".rstrip(" "))', 'out.append(f"{p[0].ljust(width)} {sep} {p[1]}")'),
      ("spaces before the separator kept", 'split.append((left.rstrip(" "), right.lstrip(" ")))',
       'split.append((left, right.lstrip(" ")))'),
      ("indentation stripped too", 'split.append((left.rstrip(" "), right.lstrip(" ")))',
       'split.append((left.strip(" "), right.lstrip(" ")))')])

code(23, 3, "text layout: ls-style columns",
     "Write a function `columns(items: list, width: int) -> list` that lays out short strings in columns the way the "
     "`ls` command does. Items fill the first column from top to bottom, then the second column, and so on: with `r` "
     "rows, the first column holds the first `r` items, the second column the next `r`, and the last column whatever "
     "remains. Each column is as wide as its longest item, columns are separated by two spaces, and spaces at the end "
     "of a line are removed. Use the smallest number of rows for which no line is longer than `width` characters; "
     "when even a single column does not fit, put one item on each line. Return the lines as a list; no items give "
     "an empty list.",
     r'''
def columns(items, width):
    n = len(items)
    if n == 0:
        return []
    for rows in range(1, n + 1):
        cols = [items[i:i + rows] for i in range(0, n, rows)]
        widths = [max(len(s) for s in col) for col in cols]
        if sum(widths) + 2 * (len(cols) - 1) <= width:
            break
    lines = []
    for r in range(rows):
        cells = [col[r].ljust(w) for col, w in zip(cols, widths) if r < len(col)]
        lines.append("  ".join(cells).rstrip())
    return lines
''',
     r'''
assert columns([], 10) == []
assert columns(["a", "b", "c"], 80) == ["a  b  c"]
assert columns(["one", "two", "three", "four", "five"], 16) == ["one  three  five", "two  four"]
assert columns(["one", "two", "three", "four", "five"], 15) == ["one    four", "two    five", "three"]
assert columns(list("abcdefg"), 9) == ["a  d  g", "b  e", "c  f"]
assert columns(["ab", "cd"], 6) == ["ab  cd"]
assert columns(["ab", "cd"], 5) == ["ab", "cd"]
assert columns(["a", "bbbb", "cc", "d"], 10) == ["a     cc", "bbbb  d"]
assert columns(["abcdef", "x"], 4) == ["abcdef", "x"]
assert columns(["solo"], 2) == ["solo"]
assert columns(["x", "y", "z", "w"], 7) == ["x  z", "y  w"]
''',
     [("items fill rows first", "        cols = [items[i:i + rows] for i in range(0, n, rows)]\n",
       "        ncols = -(-n // rows)\n        cols = [items[c::ncols] for c in range(ncols)]\n"),
      ("separator counted as one character", "sum(widths) + 2 * (len(cols) - 1) <= width", "sum(widths) + (len(cols) - 1) <= width"),
      ("trailing spaces kept", '        lines.append("  ".join(cells).rstrip())', '        lines.append("  ".join(cells))'),
      ("a line exactly `width` long rejected", "sum(widths) + 2 * (len(cols) - 1) <= width",
       "sum(widths) + 2 * (len(cols) - 1) < width"),
      ("every column as wide as the widest item", "        widths = [max(len(s) for s in col) for col in cols]\n",
       "        widths = [max(len(s) for s in items)] * len(cols)\n")])

code(24, 2, "validation: ISBN checksums",
     "Write a function `isbn_kind(text: str) -> str` that recognises book numbers. Hyphens and spaces anywhere in "
     "`text` are ignored. What remains is a valid ISBN-10 when it is ten characters long, the first nine are digits "
     "and the last is a digit or an `X` in either case (standing for 10), and the sum of each character's value "
     "times its weight, with weights 10, 9, ..., 1 from the left, is divisible by 11. It is a valid ISBN-13 when it "
     "is thirteen digits starting with 978 or 979 and the sum of the digits, weighted 1, 3, 1, 3, ... from the left, "
     "is divisible by 10. Return `\"ISBN-10\"` or `\"ISBN-13\"` for a valid number and `\"invalid\"` for anything else.",
     r'''
import re


def isbn_kind(text):
    s = text.replace("-", "").replace(" ", "")
    if re.fullmatch(r"[0-9]{9}[0-9Xx]", s):
        values = [10 if c in "Xx" else int(c) for c in s]
        if sum(v * w for v, w in zip(values, range(10, 0, -1))) % 11 == 0:
            return "ISBN-10"
    elif re.fullmatch(r"97[89][0-9]{10}", s):
        if sum(int(c) * (1 if i % 2 == 0 else 3) for i, c in enumerate(s)) % 10 == 0:
            return "ISBN-13"
    return "invalid"
''',
     r'''
assert isbn_kind("0-306-40615-2") == "ISBN-10"
assert isbn_kind("0306406153") == "invalid"
assert isbn_kind("0-8044-2957-X") == "ISBN-10"
assert isbn_kind("080442957x") == "ISBN-10"
assert isbn_kind("0-3064X-615-7") == "invalid"
assert isbn_kind("978-0-306-40615-7") == "ISBN-13"
assert isbn_kind("978 0 306 40615 7") == "ISBN-13"
assert isbn_kind("979-10-90636-07-1") == "ISBN-13"
assert isbn_kind("9780306406158") == "invalid"
assert isbn_kind("9770306406158") == "invalid"
assert isbn_kind("97803064061X7") == "invalid"
assert isbn_kind("") == "invalid" and isbn_kind("123") == "invalid" and isbn_kind("978-0-306-40615-7a") == "invalid"
''',
     [("no 978/979 prefix check", 'r"97[89][0-9]{10}"', 'r"[0-9]{13}"'),
      ("lower-case x rejected", 'r"[0-9]{9}[0-9Xx]"', 'r"[0-9]{9}[0-9X]"'),
      ("spaces not ignored", 'text.replace("-", "").replace(" ", "")', 'text.replace("-", "")'),
      ("ISBN-13 weights start with 3", "(1 if i % 2 == 0 else 3)", "(3 if i % 2 == 0 else 1)"),
      ("X accepted in any position", 'r"[0-9]{9}[0-9Xx]"', 'r"[0-9Xx]{10}"')])


# ================================================================ debug tasks
debug(1, 2, "bug: mutable default argument (record validation)",
      "`validate_user(user)` should return the list of problems with one user record, or an empty list when the "
      "record is fine. When I check several records one after another, each result also contains the problems of "
      "the records checked before it.",
      r'''
def validate_user(user, problems=[]):
    if not user.get("name"):
        problems.append("missing name")
    age = user.get("age")
    if not isinstance(age, int) or not 0 <= age <= 150:
        problems.append("bad age")
    if "@" not in user.get("email", ""):
        problems.append("bad email")
    return problems
''',
      r'''
def validate_user(user, problems=None):
    if problems is None:
        problems = []
    if not user.get("name"):
        problems.append("missing name")
    age = user.get("age")
    if not isinstance(age, int) or not 0 <= age <= 150:
        problems.append("bad age")
    if "@" not in user.get("email", ""):
        problems.append("bad email")
    return problems
''',
      r'''
assert validate_user({"name": "Ann", "age": 30, "email": "ann@example.com"}) == []
assert validate_user({"name": "", "age": 30, "email": "x@y"}) == ["missing name"]
assert validate_user({"name": "Bo", "age": 200, "email": "bo@b"}) == ["bad age"]
assert validate_user({"name": "Cy", "age": 40, "email": "nope"}) == ["bad email"]
assert validate_user({}) == ["missing name", "bad age", "bad email"]
assert validate_user({"name": "Di", "age": "41", "email": "d@d"}) == ["bad age"]
assert validate_user({"name": "Ed", "age": 0, "email": "e@e"}) == []
assert validate_user({"name": "Fa", "age": 150, "email": "f@f"}) == []
first = validate_user({"name": "Gu", "age": -1, "email": "g@g"})
second = validate_user({"name": "Hu", "age": 5, "email": "h@h"})
assert first == ["bad age"] and second == []
''')

debug(2, 2, "bug: off-by-one (pagination)",
      "`page(items, number, size)` should return page `number` of a list split into pages of `size` items, counting "
      "pages from 1, and an empty list for a page past the end. The last page comes back empty whenever the number "
      "of items is not a multiple of the page size: for example, with 25 items and pages of 10, page 3 is empty "
      "instead of holding the last 5 items.",
      r'''
def page(items, number, size):
    if number < 1 or size < 1:
        raise ValueError("number and size must be at least 1")
    pages = len(items) // size
    if number > pages:
        return []
    start = (number - 1) * size
    return items[start:start + size]
''',
      r'''
def page(items, number, size):
    if number < 1 or size < 1:
        raise ValueError("number and size must be at least 1")
    pages = (len(items) + size - 1) // size
    if number > pages:
        return []
    start = (number - 1) * size
    return items[start:start + size]
''',
      r'''
data = list(range(1, 26))
assert page(data, 1, 10) == list(range(1, 11))
assert page(data, 3, 10) == [21, 22, 23, 24, 25]
assert page(data, 4, 10) == []
assert page(data, 1, 25) == data
assert page(data, 2, 25) == []
assert page([], 1, 5) == []
assert page(list("abcdef"), 2, 4) == ["e", "f"]
assert page(list("abcdef"), 2, 3) == ["d", "e", "f"]
assert page(list("abc"), 1, 5) == ["a", "b", "c"]
assert raises(ValueError, page, data, 0, 10)
assert raises(ValueError, page, data, 1, 0)
''',
      examples=True)

debug(3, 2, "bug: wrong comparison operator (interval merging)",
      "`merge_bookings(bookings)` should combine room bookings, given as `(start, end)` pairs, that overlap into one "
      "booking, and return all bookings sorted by start. Bookings that only touch must stay apart, for example 9 to "
      "10 and 10 to 11, but at the moment they are merged into one booking from 9 to 11.",
      r'''
def merge_bookings(bookings):
    merged = []
    for start, end in sorted(bookings):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged
''',
      r'''
def merge_bookings(bookings):
    merged = []
    for start, end in sorted(bookings):
        if merged and start < merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged
''',
      r'''
assert merge_bookings([(9, 10), (10, 11)]) == [(9, 10), (10, 11)]
assert merge_bookings([(9, 11), (10, 12)]) == [(9, 12)]
assert merge_bookings([]) == []
assert merge_bookings([(13, 14), (9, 10)]) == [(9, 10), (13, 14)]
assert merge_bookings([(9, 17), (10, 11), (12, 13)]) == [(9, 17)]
assert merge_bookings([(9, 10), (10, 11), (10, 12)]) == [(9, 10), (10, 12)]
assert merge_bookings([(1, 5), (2, 3), (5, 6)]) == [(1, 5), (5, 6)]
assert merge_bookings([(1, 4), (3, 5), (5, 7)]) == [(1, 5), (5, 7)]
b = [(3, 4), (1, 2)]
merge_bookings(b)
assert b == [(3, 4), (1, 2)]
''',
      examples=True)

debug(4, 3, "bug: aliasing through a shallow copy (nested data)",
      "Every invoice made by `new_invoice` should start with no lines and no notes. After I add a line to one "
      "invoice, the next invoice I create already contains that line.",
      r'''
TEMPLATE = {"customer": None, "currency": "EUR", "lines": [], "notes": []}


def new_invoice(customer, currency="EUR"):
    invoice = dict(TEMPLATE)
    invoice["customer"] = customer
    invoice["currency"] = currency
    return invoice


def add_line(invoice, description, amount):
    invoice["lines"].append((description, amount))
    return sum(a for _, a in invoice["lines"])
''',
      r'''
import copy

TEMPLATE = {"customer": None, "currency": "EUR", "lines": [], "notes": []}


def new_invoice(customer, currency="EUR"):
    invoice = copy.deepcopy(TEMPLATE)
    invoice["customer"] = customer
    invoice["currency"] = currency
    return invoice


def add_line(invoice, description, amount):
    invoice["lines"].append((description, amount))
    return sum(a for _, a in invoice["lines"])
''',
      r'''
a = new_invoice("Acme")
assert add_line(a, "widgets", 120) == 120
assert add_line(a, "bolts", 30) == 150
b = new_invoice("Bolt Ltd", "GBP")
assert b == {"customer": "Bolt Ltd", "currency": "GBP", "lines": [], "notes": []}
assert add_line(b, "service", 99) == 99
assert a["lines"] == [("widgets", 120), ("bolts", 30)]
a["notes"].append("paid")
assert new_invoice("C")["notes"] == []
assert new_invoice("D") == {"customer": "D", "currency": "EUR", "lines": [], "notes": []}
assert a["lines"] is not b["lines"] and a["notes"] is not b["notes"]
assert b["notes"] == []
''')

debug(5, 2, "bug: integer division order (text progress bar)",
      "`progress_bar(done, total, width)` should draw a bar `width` characters wide, with `#` for the finished share "
      "of the work, rounded down, and `-` for the rest; values of `done` outside 0 to `total` are clamped. The bar "
      "stays completely empty until the job is finished and then jumps straight to full.",
      r'''
def progress_bar(done, total, width=20):
    if total <= 0:
        raise ValueError("total must be positive")
    done = min(max(done, 0), total)
    filled = done // total * width
    return "#" * filled + "-" * (width - filled)
''',
      r'''
def progress_bar(done, total, width=20):
    if total <= 0:
        raise ValueError("total must be positive")
    done = min(max(done, 0), total)
    filled = done * width // total
    return "#" * filled + "-" * (width - filled)
''',
      r'''
assert progress_bar(0, 10) == "-" * 20
assert progress_bar(5, 10) == "#" * 10 + "-" * 10
assert progress_bar(10, 10) == "#" * 20
assert progress_bar(1, 3, 10) == "###-------"
assert progress_bar(2, 3, 10) == "######----"
assert progress_bar(15, 10, 4) == "####"
assert progress_bar(-2, 10, 4) == "----"
assert progress_bar(999, 1000, 10) == "#########-"
assert progress_bar(1, 1000, 10) == "-" * 10
assert raises(ValueError, progress_bar, 1, 0)
''')

debug(6, 3, "bug: shadowed variable (order totals)",
      "`order_total(items, rate)` should return an order's total: each item's price times quantity plus that item's "
      "VAT, summed, with the order discount `rate` then taken off (0.25 means 25% off), rounded to cents. The totals "
      "are wrong whenever the items carry VAT: for example, one item at 100.00 with 20% VAT and a 10% discount "
      "should come to 108.00.",
      r'''
def order_total(items, rate):
    """items: (name, unit_price, quantity, vat_rate) tuples; rate: the discount on the whole order."""
    total = 0.0
    for name, price, quantity, rate in items:
        total += price * quantity * (1 + rate)
    return round(total * (1 - rate), 2)
''',
      r'''
def order_total(items, rate):
    """items: (name, unit_price, quantity, vat_rate) tuples; rate: the discount on the whole order."""
    total = 0.0
    for name, price, quantity, vat in items:
        total += price * quantity * (1 + vat)
    return round(total * (1 - rate), 2)
''',
      r'''
assert order_total([("lamp", 100.0, 1, 0.2)], 0.1) == 108.0
assert order_total([("pen", 2.0, 5, 0.0)], 0.1) == 9.0
assert order_total([("book", 10.0, 1, 0.0), ("lamp", 20.0, 1, 0.25)], 0.5) == 17.5
assert order_total([], 0.3) == 0.0
assert order_total([("a", 4.0, 3, 0.5)], 0.0) == 18.0
assert order_total([("a", 1.0, 1, 0.2)], 0.2) == 0.96
assert order_total([("x", 0.1, 3, 0.0)], 0.0) == 0.3
assert order_total([("a", 50.0, 2, 0.1), ("b", 10.0, 1, 0.0)], 0.25) == 90.0
assert order_total([("a", 19.99, 1, 0.0)], 0.0) == 19.99
assert order_total([("a", 5.0, 2, 0.2)], 1.0) == 0.0
''',
      examples=True)

debug(7, 2, "bug: missing edge cases (runs of integers)",
      "`group_runs(nums)` should turn a sorted list of distinct integers into `(first, last)` pairs, one for each run "
      "of consecutive numbers; for example, `[1, 2, 3, 7, 8, 10]` should give `[(1, 3), (7, 8), (10, 10)]`. The last "
      "run is always missing from the result, and an empty list makes it crash.",
      r'''
def group_runs(nums):
    runs = []
    start = prev = nums[0]
    for n in nums[1:]:
        if n == prev + 1:
            prev = n
        else:
            runs.append((start, prev))
            start = prev = n
    return runs
''',
      r'''
def group_runs(nums):
    if not nums:
        return []
    runs = []
    start = prev = nums[0]
    for n in nums[1:]:
        if n == prev + 1:
            prev = n
        else:
            runs.append((start, prev))
            start = prev = n
    runs.append((start, prev))
    return runs
''',
      r'''
assert group_runs([1, 2, 3, 7, 8, 10]) == [(1, 3), (7, 8), (10, 10)]
assert group_runs([]) == []
assert group_runs([5]) == [(5, 5)]
assert group_runs([1, 3, 5]) == [(1, 1), (3, 3), (5, 5)]
assert group_runs([4, 5, 6]) == [(4, 6)]
assert group_runs([-2, -1, 0, 2]) == [(-2, 0), (2, 2)]
assert group_runs([0, 1, 3, 4]) == [(0, 1), (3, 4)]
assert group_runs([10, 11, 12, 20, 21]) == [(10, 12), (20, 21)]
assert group_runs([7, 8]) == [(7, 8)]
''',
      examples=True)

debug(8, 3, "bug: swallowed exception (config parsing)",
      "`parse_config(text)` should read `key = value` lines into a dict, skipping blank lines and lines that start "
      "with `#`, and turn values that are whole numbers into ints. Any other line is an error and should raise "
      "ValueError with a message that starts with `line N:`, as it already does for a line with an empty key. "
      "Instead, lines without an `=` are silently skipped.",
      r'''
def parse_config(text):
    config = {}
    for number, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        try:
            key, value = line.split("=", 1)
        except ValueError:
            continue
        key, value = key.strip(), value.strip()
        if not key:
            raise ValueError(f"line {number}: missing key")
        try:
            config[key] = int(value)
        except ValueError:
            config[key] = value
    return config
''',
      r'''
def parse_config(text):
    config = {}
    for number, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        try:
            key, value = line.split("=", 1)
        except ValueError:
            raise ValueError(f"line {number}: expected key = value") from None
        key, value = key.strip(), value.strip()
        if not key:
            raise ValueError(f"line {number}: missing key")
        try:
            config[key] = int(value)
        except ValueError:
            config[key] = value
    return config
''',
      r'''
def error_of(text):
    try:
        parse_config(text)
    except ValueError as e:
        return str(e)
    return None
assert parse_config("") == {}
assert parse_config("a = 1\nb = hello") == {"a": 1, "b": "hello"}
assert parse_config("# comment\n\n  port=8080  \n") == {"port": 8080}
assert parse_config("x = 1 = 2") == {"x": "1 = 2"}
assert parse_config("neg = -5\nf = 2.5") == {"neg": -5, "f": "2.5"}
assert parse_config("a = 1\na = 2") == {"a": 2}
assert parse_config("empty =") == {"empty": ""}
assert (error_of("a = 1\n\njust words\nb = 2") or "").startswith("line 3:")
assert (error_of("= 5") or "").startswith("line 1:")
assert (error_of("ok = 1\n# note\nbroken") or "").startswith("line 3:")
assert error_of("ok = 1\n# fine = no\n") is None
''')

debug(9, 2, "bug: iterator consumed twice (statistics)",
      "`summarize(readings)` should return the minimum, the maximum and the mean of the readings as a tuple, or "
      "`(None, None, None)` when there are none. It works when I pass a list, but when I pass a generator, such as "
      "readings streamed from a file, it raises an exception.",
      r'''
def summarize(readings):
    if not readings:
        return (None, None, None)
    low = min(readings)
    high = max(readings)
    mean = sum(readings) / len(readings)
    return (low, high, mean)
''',
      r'''
def summarize(readings):
    readings = list(readings)
    if not readings:
        return (None, None, None)
    low = min(readings)
    high = max(readings)
    mean = sum(readings) / len(readings)
    return (low, high, mean)
''',
      r'''
assert summarize([3, 1, 2]) == (1, 3, 2.0)
assert summarize([]) == (None, None, None)
assert summarize(x for x in [4, 8]) == (4, 8, 6.0)
assert summarize(iter([])) == (None, None, None)
assert summarize(range(1, 5)) == (1, 4, 2.5)
assert summarize(v * 2 for v in [1, 2, 3]) == (2, 6, 4.0)
assert summarize([5]) == (5, 5, 5.0)
assert summarize(map(float, ["1.5", "2.5"])) == (1.5, 2.5, 2.0)
assert summarize(()) == (None, None, None)
data = [9, 7]
assert summarize(data) == (7, 9, 8.0) and data == [9, 7]
''')

debug(10, 3, "bug: late-binding closures (validators)",
      "`make_validators(limits)` should return one check function for each `(field, low, high)` entry, and each "
      "check should tell whether `record[field]` lies between `low` and `high` inclusive. Every check behaves like "
      "the last one in the list.",
      r'''
def make_validators(limits):
    checks = []
    for field, low, high in limits:
        checks.append(lambda record: low <= record[field] <= high)
    return checks


def validate(record, limits):
    return [check(record) for check in make_validators(limits)]
''',
      r'''
def make_validators(limits):
    checks = []
    for field, low, high in limits:
        checks.append(lambda record, field=field, low=low, high=high: low <= record[field] <= high)
    return checks


def validate(record, limits):
    return [check(record) for check in make_validators(limits)]
''',
      r'''
limits = [("age", 0, 120), ("height", 50, 250), ("score", 0, 10)]
checks = make_validators(limits)
assert len(checks) == 3
assert [c({"age": 30, "height": 180, "score": 11}) for c in checks] == [True, True, False]
assert validate({"age": 121, "height": 180, "score": 5}, limits) == [False, True, True]
assert validate({"age": 0, "height": 50, "score": 10}, limits) == [True, True, True]
assert validate({"age": -1, "height": 251, "score": 0}, limits) == [False, False, True]
assert make_validators([]) == []
single = make_validators([("x", 1, 2)])
assert single[0]({"x": 2}) is True and single[0]({"x": 3}) is False
two = make_validators([("a", 0, 0), ("b", 5, 5)])
assert two[0]({"a": 0, "b": 0}) is True and two[1]({"a": 5, "b": 5}) is True
assert two[0]({"a": 5, "b": 0}) is False
''')


# ================================================================ build and verify
EXAMPLE_RE = re.compile(r"\bfor example\b", re.I)


def apply_mutant(ref, mutant):
    name, *edits = mutant
    edits = [tuple(edits)] if len(edits) == 2 else edits[0]
    out = ref
    for old, new in edits:
        assert out.count(old) == 1, f"mutant {name!r}: {old!r} occurs {out.count(old)} times in the reference"
        out = out.replace(old, new)
    assert out != ref, f"mutant {name!r} changes nothing"
    return name, out


def test_source(tests):
    tests = tests.strip("\n") + "\n"
    return RAISES.lstrip("\n") + tests if "raises(" in tests else tests


def assert_lines(tests):
    return sum(1 for line in tests.splitlines() if line.startswith("assert "))


def top_level_names(source):
    return {n.name for n in ast.parse(source).body if isinstance(n, (ast.FunctionDef, ast.ClassDef))}


def calibration_names():
    """Every function and class name build_calibration.py defines, its task references included."""
    with open(os.path.join(HERE, "build_calibration.py")) as f:
        return set(re.findall(r"\b(?:def|class)\s+(\w+)", f.read()))


def verify(kind, t, taken):
    """Checks one task and returns (task dict, report row). Raises AssertionError on any fault."""
    tid = f"dev-{kind}-{t['n']:02d}"
    tests = test_source(t["tests"])
    n_asserts = assert_lines(tests)
    assert 8 <= n_asserts <= 15, f"{tid}: {n_asserts} assert lines, want 8 to 15"
    assert t["level"] in (2, 3), f"{tid}: level {t['level']}"
    assert bool(EXAMPLE_RE.search(t["spec"])) == t["examples"], f"{tid}: the examples flag does not match the prompt"
    assert "assert " not in t["spec"], f"{tid}: the prompt shows a test"
    clash = top_level_names(t["ref"]) & taken
    assert not clash, f"{tid}: build_calibration.py already defines {sorted(clash)}"
    ok, info = run_python_tests(t["ref"], tests)
    assert ok, f"{tid}: the reference fails its own tests: {info}"
    task = {"id": tid, "kind": kind, "cat": kind, "level": t["level"], "topic": t["topic"], "examples": t["examples"]}
    if kind == "code":
        assert len(t["mutants"]) >= 3, f"{tid}: fewer than 3 mutants"
        names = [m[0] for m in t["mutants"]]
        assert len(set(names)) == len(names), f"{tid}: two mutants share a name"
        mutants = []
        for m in t["mutants"]:
            name, source = apply_mutant(t["ref"], m)
            compile(source, f"{tid} mutant", "exec")  # a mutant must be a working program, not a syntax error
            survived, _ = run_python_tests(source, tests, timeout=10)
            assert not survived, f"{tid}: the tests accept the mutant {name!r}"
            mutants.append({"name": name, "code": source.strip() + "\n"})
        prompt = CODE_INTRO + t["spec"]
        check = f"reference passes; {len(mutants)}/{len(mutants)} mutants rejected"
    else:
        assert top_level_names(t["buggy"]) == top_level_names(t["ref"]), f"{tid}: the fix renames something"
        bad, _ = run_python_tests(t["buggy"], tests, timeout=10)
        assert not bad, f"{tid}: the buggy code passes its tests"
        prompt = DEBUG_INTRO + t["spec"] + "\n\n```python\n" + t["buggy"].strip() + "\n```"
        check = "fix passes; buggy code fails"
    task.update({"messages": [{"role": "user", "content": prompt}],
                 "grader": {"type": "python_tests", "tests": tests},
                 "max_tokens": MAX_TOKENS,
                 "reference": t["ref"].strip() + "\n"})
    if kind == "code":
        task["mutants"] = mutants
    else:
        task["buggy"] = t["buggy"].strip() + "\n"
    return task, (tid, t["level"], t["topic"], "yes" if t["examples"] else "no", n_asserts, check)


def main():
    only = set(sys.argv[1:])  # optional task ids, to check a few tasks without writing the set
    taken = calibration_names()
    tasks, rows = [], []
    for kind, items in (("code", CODE), ("debug", DEBUG)):
        assert [t["n"] for t in items] == list(range(1, len(items) + 1)), f"{kind} tasks are not numbered 1..n"
        for t in items:
            if only and f"dev-{kind}-{t['n']:02d}" not in only:
                continue
            task, row = verify(kind, t, taken)
            tasks.append(task)
            rows.append(row)
    width = max(len(r[2]) for r in rows)
    for tid, level, topic, examples, n_asserts, check in rows:
        print(f"{tid:13} L{level}  {topic:{width}}  examples={examples:3}  asserts={n_asserts:2}  {check}")
    if only:
        print(f"checked {len(tasks)} task(s); dev.json not written")
        return
    code_tasks = [t for t in tasks if t["kind"] == "code"]
    assert len(code_tasks) == 24 and len(tasks) - len(code_tasks) == 10, "want 24 code and 10 debug tasks"
    levels = [t["level"] for t in code_tasks]
    assert levels.count(2) == 12 and levels.count(3) == 12, "want 12 code tasks at level 2 and 12 at level 3"
    prompts = [t["messages"][0]["content"] for t in tasks]
    assert len(set(prompts)) == len(prompts), "two tasks share a prompt"
    out = os.path.join(HERE, "tasks", "dev.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"tasks": tasks}, f, indent=1, ensure_ascii=False)
        f.write("\n")
    n_mutants = sum(len(t["mutants"]) for t in code_tasks)
    print(f"wrote {len(tasks)} tasks ({len(code_tasks)} code, {len(tasks) - len(code_tasks)} debug) to "
          f"{os.path.relpath(out)}; {n_mutants} mutants, all rejected; "
          f"{sum(t['examples'] for t in tasks)} prompts state examples")


if __name__ == "__main__":
    main()
