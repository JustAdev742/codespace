#!/usr/bin/env python3
"""Builds tasks/trail.json, the Trail eval task set.

Every reference answer is either computed here or checked here:
  * numeric answers are derived by code, not typed in by hand;
  * coding tasks carry a reference solution that must pass the hidden tests,
    and each buggy snippet in a debugging task must FAIL them, before the task
    is written out.

The tasks are original to this project (no benchmark is copied), so scores are
only comparable between models run through this harness.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import random
import sys
from itertools import combinations

sys.path.insert(0, os.path.dirname(__file__))
from graders import run_python_tests  # noqa: E402

TASKS: list[dict] = []
ANSWER_LINE = "\n\nFinish with one line of the form `Answer: <value>`."


def add(id_, cat, level, grader, user=None, messages=None, system=None, max_tokens=320, tools=None, canary=False, **extra):
    if messages is None:
        messages = [{"role": "user", "content": user}]
    if system:
        messages = [{"role": "system", "content": system}] + messages
    if cat in ("reason", "math"):
        max_tokens = max(max_tokens, 512)  # room to show working before the Answer line
    task = {"id": id_, "cat": cat, "level": level, "messages": messages, "grader": grader, "max_tokens": max_tokens}
    if tools:
        task["tools"] = tools
    if canary:
        task["canary"] = True
    task.update(extra)
    TASKS.append(task)


def numeric(v, tol=0):
    return {"type": "numeric", "answer": v, "tol": tol}


def exact(*answers, contains_ok=True):
    return {"type": "exact", "answers": list(answers), "contains_ok": contains_ok}


# ---------------------------------------------------------------- reasoning
def build_reason():
    add("reason-01", "reason", 1, numeric(18 // 3 * 4), canary=True,
        user="A shop sells pens at 3 for $4. How many dollars do 18 pens cost?" + ANSWER_LINE)

    # Tom = 2*Ann, (Tom+6)+(Ann+6) = 48
    ann = next(a for a in range(1, 60) if 2 * a + 6 + a + 6 == 48)
    add("reason-02", "reason", 1, numeric(ann),
        user="Tom is twice as old as Ann. In 6 years the sum of their ages will be 48. How old is Ann now?" + ANSWER_LINE)

    rate = 1 / 6 + 1 / 3 - 1 / 4
    add("reason-03", "reason", 2, numeric(round(1 / rate, 6), tol=0.01), canary=True,
        user="Pipe A fills a tank in 6 hours and pipe B fills it in 3 hours. A drain empties the full tank in 4 hours. "
             "Starting empty with both pipes and the drain open, how many hours does it take to fill the tank?" + ANSWER_LINE)

    add("reason-04", "reason", 2, exact("Bo"),
        user="Five runners finish a race with no ties: Ana, Bo, Cy, Di and Eli. Ana finished before Bo but after Cy. "
             "Di finished before Eli but after Bo. Who finished third?" + ANSWER_LINE)

    free = {"Kim": {"Mon", "Wed", "Thu"}, "Lee": {"Tue", "Wed", "Fri"}, "Sam": {"Wed", "Thu", "Fri"}, "Pat": {"Mon", "Wed", "Fri"}}
    common = set.intersection(*free.values())
    assert common == {"Wed"}
    add("reason-05", "reason", 1, exact("Wednesday", "Wed"), canary=True,
        user="Kim is free on Monday, Wednesday and Thursday. Lee is free on Tuesday, Wednesday and Friday. Sam is free on "
             "Wednesday, Thursday and Friday. Pat is free on Monday, Wednesday and Friday. On which single day can all four meet?" + ANSWER_LINE)

    d0, d1 = dt.date(2025, 3, 14), dt.date(2025, 5, 2)
    assert d0.strftime("%A") == "Friday"
    add("reason-06", "reason", 2, exact(d1.strftime("%A")),
        user="14 March 2025 was a Friday. What day of the week was 2 May 2025?" + ANSWER_LINE)

    crt = next(n for n in range(1, 500) if n % 3 == 2 and n % 5 == 3 and n % 7 == 2)
    add("reason-07", "reason", 3, numeric(crt),
        user="What is the smallest positive integer that leaves remainder 2 when divided by 3, remainder 3 when divided by 5, "
             "and remainder 2 when divided by 7?" + ANSWER_LINE)

    committees = sum(math.comb(6, w) * math.comb(5, 4 - w) for w in range(2, 5))
    add("reason-08", "reason", 3, numeric(committees), canary=True,
        user="A committee of 4 people is chosen from 6 women and 5 men. How many different committees contain at least 2 women?" + ANSWER_LINE)

    add("reason-09", "reason", 3, exact("mixed", "both", "apples and oranges"),
        user="Three boxes are labelled 'apples', 'oranges' and 'mixed'. Every label is wrong. You take one fruit from the box "
             "labelled 'mixed' and it is an apple. What does the box labelled 'oranges' actually contain: apples, oranges or mixed?" + ANSWER_LINE)

    def snail(depth, up, down):
        pos, day = 0, 0
        while True:
            day += 1
            pos += up
            if pos >= depth:
                return day
            pos -= down
    add("reason-10", "reason", 2, numeric(snail(20, 5, 3)),
        user="A snail is at the bottom of a 20 metre well. Each day it climbs 5 metres and each night it slips back 3 metres. "
             "On which day does it first reach the top?" + ANSWER_LINE)

    def reading(pages, per_day, skip):
        day, left = 0, pages
        while left > 0:
            day += 1
            if day % skip != 0:
                left -= per_day
        return day
    add("reason-11", "reason", 2, numeric(reading(520, 40, 7)),
        user="Lena reads 40 pages a day of a 520-page book, but she reads nothing on every 7th day (day 7, day 14, ...). "
             "If she starts on day 1, on which day does she finish the book?" + ANSWER_LINE)

    p = 0.01 * 0.90 / (0.01 * 0.90 + 0.99 * 0.05)
    add("reason-12", "reason", 3, numeric(round(p * 100), tol=0.5),
        user="1% of the parts a factory makes are defective. A scanner flags 90% of defective parts and also flags 5% of good parts. "
             "A part is flagged. What is the probability, as a percentage rounded to the nearest whole number, that it is actually defective?" + ANSWER_LINE)

    grams = 200 / 12 * 250
    add("reason-13", "reason", 2, numeric(math.ceil(grams / 1500)),
        user="A recipe uses 250 g of flour for every 12 cookies. Flour is sold only in 1.5 kg bags. "
             "How many bags must you buy to bake 200 cookies?" + ANSWER_LINE)

    # bridge and torch, brute force over the classic strategy space
    def bridge(times):
        best = [10 ** 9]

        def rec(left, right, torch_left, total):
            if total >= best[0]:
                return
            if not left:
                best[0] = total
                return
            if torch_left:
                for a, b in combinations(sorted(left), 2):
                    rec(left - {a, b}, right | {a, b}, False, total + max(a, b))
                if len(left) == 1:
                    (a,) = left
                    rec(set(), right | {a}, False, total + a)
            else:
                for a in sorted(right):
                    rec(left | {a}, right - {a}, True, total + a)
        rec(set(times), set(), True, 0)
        return best[0]
    add("reason-14", "reason", 3, numeric(bridge([1, 2, 5, 10])),
        user="Four people must cross a narrow bridge at night with one torch. At most two can cross at a time and the torch must be "
             "carried on every crossing. They take 1, 2, 5 and 10 minutes to cross; a pair walks at the slower person's pace. "
             "What is the minimum total time in minutes for all four to get across?" + ANSWER_LINE)


# ---------------------------------------------------------------- exact maths
def build_math():
    add("math-01", "math", 2, numeric(4827 * 3619), canary=True, user="Compute 4827 × 3619 exactly." + ANSWER_LINE)
    add("math-02", "math", 2, numeric(987654321 % 97), user="What is the remainder when 987654321 is divided by 97?" + ANSWER_LINE)
    add("math-03", "math", 2, numeric(math.gcd(462462, 10710)), user="What is the greatest common divisor of 462462 and 10710?" + ANSWER_LINE)
    s = sum(n for n in range(1, 251) if n % 3 == 0 or n % 7 == 0)
    add("math-04", "math", 2, numeric(s), canary=True,
        user="What is the sum of all integers from 1 to 250 inclusive that are divisible by 3 or by 7?" + ANSWER_LINE)
    add("math-05", "math", 3, numeric(pow(2, 47, 1000)), user="What are the last three digits of 2^47? Give them as a number." + ANSWER_LINE)
    tz = sum(125 // 5 ** k for k in range(1, 5))
    add("math-06", "math", 2, numeric(tz), user="How many trailing zeros does 125! (125 factorial) have?" + ANSWER_LINE)
    add("math-07", "math", 1, numeric(5), canary=True, user="Solve for x: 3x + 7 = 2(5x − 14)." + ANSWER_LINE)
    ci = round(2500 * 1.04 ** 7, 2)
    add("math-08", "math", 2, numeric(ci, tol=0.011),
        user="$2500 is invested at 4% annual interest, compounded once a year. What is it worth after 7 years, to the nearest cent?" + ANSWER_LINE)
    fib = [0, 1, 1]
    while len(fib) <= 30:
        fib.append(fib[-1] + fib[-2])
    add("math-09", "math", 2, numeric(fib[30]), user="With F(1) = 1 and F(2) = 1, what is the 30th Fibonacci number F(30)?" + ANSWER_LINE)
    add("math-10", "math", 1, numeric(0.175 * 2480 + 3 / 8 * 1016), user="What is 17.5% of 2480 plus three eighths of 1016?" + ANSWER_LINE)
    m = [[2, -1, 3], [4, 0, -2], [1, 5, 7]]
    det = (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
           + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))
    add("math-11", "math", 3, numeric(det), user="Compute the determinant of the 3×3 matrix with rows [2, −1, 3], [4, 0, −2] and [1, 5, 7]." + ANSWER_LINE)
    add("math-12", "math", 1, numeric(0x3F7A), user="Convert the hexadecimal number 3F7A to decimal." + ANSWER_LINE)


# ---------------------------------------------------------------- code generation
CODE_INTRO = "Write Python 3 code (standard library only). Reply with a single ```python code block containing the complete solution and nothing else.\n\n"

CODE_TASKS = [
    # (id, level, spec, reference, tests, canary)
    ("code-01", 1,
     "Write a function `is_palindrome(s: str) -> bool` that returns True when `s` reads the same forwards and backwards, "
     "ignoring case and ignoring every character that is not a letter or digit. The empty string is a palindrome.",
     '''
def is_palindrome(s):
    t = [c.lower() for c in s if c.isalnum()]
    return t == t[::-1]
''',
     '''
assert is_palindrome("A man, a plan, a canal: Panama") is True
assert is_palindrome("race a car") is False
assert is_palindrome("") is True
assert is_palindrome("No 'x' in Nixon") is True
assert is_palindrome("ab") is False
assert is_palindrome("1a2") is False
assert is_palindrome("12321") is True
'''),
    ("code-02", 1,
     "Write a function `run_length_encode(s: str) -> str` that replaces each run of the same character with the character "
     "followed by the run length, for example `\"aaabcc\"` becomes `\"a3b1c2\"`. The empty string encodes to the empty string.",
     '''
def run_length_encode(s):
    out, i = [], 0
    while i < len(s):
        j = i
        while j < len(s) and s[j] == s[i]:
            j += 1
        out.append(f"{s[i]}{j - i}")
        i = j
    return "".join(out)
''',
     '''
assert run_length_encode("aaabcc") == "a3b1c2"
assert run_length_encode("") == ""
assert run_length_encode("z") == "z1"
assert run_length_encode("aabbaa") == "a2b2a2"
assert run_length_encode("x" * 12) == "x12"
'''),
    ("code-03", 2,
     "Write a function `merge_intervals(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]`. Each interval is "
     "`(start, end)` with `start <= end`. Merge every pair of intervals that overlap or touch (so `(1, 3)` and `(3, 5)` merge "
     "into `(1, 5)`) and return the merged intervals as tuples sorted by start. The input may be unsorted and must not be modified.",
     '''
def merge_intervals(intervals):
    out = []
    for s, e in sorted(intervals):
        if out and s <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out
''',
     '''
assert [tuple(x) for x in merge_intervals([(1, 3), (2, 6), (8, 10), (15, 18)])] == [(1, 6), (8, 10), (15, 18)]
assert [tuple(x) for x in merge_intervals([(1, 3), (3, 5)])] == [(1, 5)]
assert [tuple(x) for x in merge_intervals([])] == []
assert [tuple(x) for x in merge_intervals([(5, 7), (1, 2), (2, 4), (6, 6)])] == [(1, 4), (5, 7)]
assert [tuple(x) for x in merge_intervals([(1, 10), (2, 3), (4, 5)])] == [(1, 10)]
src = [(4, 5), (1, 2)]
merge_intervals(src)
assert src == [(4, 5), (1, 2)]
'''),
    ("code-04", 2,
     "Write a function `int_to_roman(n: int) -> str` for 1 <= n <= 3999 using standard subtractive notation "
     "(4 is IV, 9 is IX, 40 is XL, 90 is XC, 400 is CD, 900 is CM). Raise `ValueError` for values outside that range.",
     '''
def int_to_roman(n):
    if not 1 <= n <= 3999:
        raise ValueError("out of range")
    table = [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]
    out = []
    for v, s in table:
        while n >= v:
            out.append(s)
            n -= v
    return "".join(out)
''',
     '''
assert int_to_roman(1) == "I"
assert int_to_roman(4) == "IV"
assert int_to_roman(9) == "IX"
assert int_to_roman(58) == "LVIII"
assert int_to_roman(1994) == "MCMXCIV"
assert int_to_roman(3999) == "MMMCMXCIX"
assert int_to_roman(444) == "CDXLIV"
for bad in (0, 4000, -3):
    try:
        int_to_roman(bad)
        raise AssertionError("expected ValueError")
    except ValueError:
        pass
'''),
    ("code-05", 2,
     "Write a function `top_k_words(text: str, k: int) -> list[tuple[str, int]]`. Split the text into words made of letters "
     "and apostrophes only (anything else separates words), lowercase them, count them, and return the `k` most frequent as "
     "`(word, count)` tuples. Order by count descending, breaking ties alphabetically. If there are fewer than `k` distinct words return them all.",
     '''
import re
from collections import Counter
def top_k_words(text, k):
    counts = Counter(w.lower() for w in re.findall(r"[A-Za-z']+", text))
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:k]
''',
     '''
r = top_k_words("The cat and the hat. The CAT sat!", 2)
assert [tuple(x) for x in r] == [("the", 3), ("cat", 2)]
r = top_k_words("b a c a b c", 3)
assert [tuple(x) for x in r] == [("a", 2), ("b", 2), ("c", 2)]
assert top_k_words("", 5) == []
r = top_k_words("don't stop, don't!", 1)
assert [tuple(x) for x in r] == [("don't", 2)]
r = top_k_words("one two", 10)
assert [tuple(x) for x in r] == [("one", 1), ("two", 1)]
r = top_k_words("x9y x_y", 2)
assert [tuple(x) for x in r] == [("x", 2), ("y", 2)]
'''),
    ("code-06", 2,
     "Write a function `parse_duration(s: str) -> int` that converts strings such as `\"1h30m15s\"`, `\"45m\"`, `\"2h\"` or "
     "`\"90s\"` into a total number of seconds. Units are `h`, `m`, `s`; each may appear at most once and they must appear in "
     "that order; numbers are non-negative integers. Raise `ValueError` for anything else, including the empty string.",
     '''
import re
def parse_duration(s):
    m = re.fullmatch(r"(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?", s)
    if not s or not m:
        raise ValueError(s)
    h, mi, se = (int(x) if x else 0 for x in m.groups())
    return h * 3600 + mi * 60 + se
''',
     '''
assert parse_duration("1h30m15s") == 5415
assert parse_duration("45m") == 2700
assert parse_duration("2h") == 7200
assert parse_duration("90s") == 90
assert parse_duration("1h5s") == 3605
assert parse_duration("0s") == 0
for bad in ("", "5", "1m1h", "1h1h", "h", "1.5h", "10 m", "-1s", "1d"):
    try:
        parse_duration(bad)
        raise AssertionError("expected ValueError for " + repr(bad))
    except ValueError:
        pass
'''),
    ("code-07", 3,
     "Write a class `LRUCache` with `__init__(self, capacity: int)`, `get(self, key)` and `put(self, key, value)`. "
     "`get` returns the value or `None` if the key is absent and marks the key as most recently used. `put` inserts or updates "
     "a key and marks it most recently used; when the cache would exceed `capacity` it evicts the least recently used key. "
     "A capacity of 0 stores nothing.",
     '''
from collections import OrderedDict
class LRUCache:
    def __init__(self, capacity):
        self.capacity = capacity
        self.d = OrderedDict()
    def get(self, key):
        if key not in self.d:
            return None
        self.d.move_to_end(key)
        return self.d[key]
    def put(self, key, value):
        if self.capacity <= 0:
            return
        self.d[key] = value
        self.d.move_to_end(key)
        if len(self.d) > self.capacity:
            self.d.popitem(last=False)
''',
     '''
c = LRUCache(2)
c.put("a", 1); c.put("b", 2)
assert c.get("a") == 1
c.put("c", 3)
assert c.get("b") is None
assert c.get("a") == 1 and c.get("c") == 3
c.put("a", 10)
c.put("d", 4)
assert c.get("c") is None and c.get("a") == 10 and c.get("d") == 4
z = LRUCache(0)
z.put("x", 1)
assert z.get("x") is None
o = LRUCache(1)
o.put(1, "one"); o.put(2, "two")
assert o.get(1) is None and o.get(2) == "two"
'''),
    ("code-08", 3,
     "Write a function `topo_sort(deps: dict[str, list[str]]) -> list[str]`. `deps[x]` lists the items that must come before "
     "`x`. Items that appear only inside a dependency list are also part of the graph. Return every item exactly once in an "
     "order where each item comes after all of its dependencies. Raise `ValueError` if the dependencies contain a cycle.",
     '''
def topo_sort(deps):
    nodes = set(deps)
    for v in deps.values():
        nodes.update(v)
    state, out = {}, []
    def visit(n):
        if state.get(n) == 2:
            return
        if state.get(n) == 1:
            raise ValueError("cycle")
        state[n] = 1
        for d in sorted(deps.get(n, [])):
            visit(d)
        state[n] = 2
        out.append(n)
    for n in sorted(nodes):
        visit(n)
    return out
''',
     '''
def check(deps):
    order = topo_sort(deps)
    nodes = set(deps)
    for v in deps.values():
        nodes.update(v)
    assert sorted(order) == sorted(nodes), order
    pos = {n: i for i, n in enumerate(order)}
    for n, ds in deps.items():
        for d in ds:
            assert pos[d] < pos[n], (d, n, order)
check({"build": ["compile"], "compile": ["fetch"], "test": ["build"], "fetch": []})
check({"a": ["b", "c"], "b": ["d"], "c": ["d"]})
check({})
check({"solo": []})
for bad in ({"a": ["b"], "b": ["a"]}, {"a": ["a"]}, {"a": ["b"], "b": ["c"], "c": ["a"], "d": []}):
    try:
        topo_sort(bad)
        raise AssertionError("expected ValueError")
    except ValueError:
        pass
'''),
    ("code-09", 3,
     "Write a function `evaluate(expr: str) -> float` that evaluates an arithmetic expression containing non-negative decimal "
     "numbers, the binary operators `+ - * /`, unary minus, parentheses and spaces, with the usual precedence and left "
     "associativity. Do not use `eval`, `exec` or `compile`. Raise `ValueError` for malformed expressions and "
     "`ZeroDivisionError` for division by zero.",
     '''
def evaluate(expr):
    toks, i = [], 0
    while i < len(expr):
        c = expr[i]
        if c.isspace():
            i += 1
        elif c.isdigit() or c == ".":
            j = i
            while j < len(expr) and (expr[j].isdigit() or expr[j] == "."):
                j += 1
            try:
                toks.append(float(expr[i:j]))
            except ValueError:
                raise ValueError("bad number")
            i = j
        elif c in "+-*/()":
            toks.append(c); i += 1
        else:
            raise ValueError("bad char")
    pos = [0]
    def peek():
        return toks[pos[0]] if pos[0] < len(toks) else None
    def take():
        t = peek(); pos[0] += 1; return t
    def atom():
        t = take()
        if t == "-":
            return -atom()
        if t == "(":
            v = expr_()
            if take() != ")":
                raise ValueError("paren")
            return v
        if isinstance(t, float):
            return t
        raise ValueError("unexpected")
    def term():
        v = atom()
        while peek() in ("*", "/"):
            if take() == "*":
                v *= atom()
            else:
                d = atom()
                if d == 0:
                    raise ZeroDivisionError
                v /= d
        return v
    def expr_():
        v = term()
        while peek() in ("+", "-"):
            if take() == "+":
                v += term()
            else:
                v -= term()
        return v
    v = expr_()
    if pos[0] != len(toks):
        raise ValueError("trailing")
    return v
''',
     '''
import inspect, sys
def close(a, b):
    return abs(a - b) < 1e-9
assert close(evaluate("1 + 2 * 3"), 7)
assert close(evaluate("(1 + 2) * 3"), 9)
assert close(evaluate("10 / 4"), 2.5)
assert close(evaluate("2 - 3 - 4"), -5)
assert close(evaluate("-3 + 5"), 2)
assert close(evaluate("2 * -(1 + 1)"), -4)
assert close(evaluate("  7  "), 7)
assert close(evaluate("1.5 * 4"), 6)
assert close(evaluate("8 / 2 / 2"), 2)
assert close(evaluate("((2))"), 2)
for bad in ("", "1 +", "(1 + 2", "1 2", "a + 1", "1 + * 2", ")"):
    try:
        evaluate(bad)
        raise AssertionError("expected ValueError for " + repr(bad))
    except ValueError:
        pass
try:
    evaluate("1 / (2 - 2)")
    raise AssertionError("expected ZeroDivisionError")
except ZeroDivisionError:
    pass
import re as _re
src = inspect.getsource(sys.modules["solution"])
assert not _re.search(r"(?<![\\w.])(eval|exec|compile)\\s*\\(", src), "eval/exec/compile is not allowed"
'''),
    ("code-10", 2,
     "Write a function `spiral(matrix: list[list[int]]) -> list[int]` that returns the elements of a rectangular matrix in "
     "clockwise spiral order starting from the top-left corner. An empty matrix returns an empty list.",
     '''
def spiral(matrix):
    out = []
    m = [row[:] for row in matrix]
    while m and m[0]:
        out.extend(m.pop(0))
        m = [list(r) for r in zip(*m)][::-1]
    return out
''',
     '''
assert spiral([[1, 2, 3], [4, 5, 6], [7, 8, 9]]) == [1, 2, 3, 6, 9, 8, 7, 4, 5]
assert spiral([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]]) == [1, 2, 3, 4, 8, 12, 11, 10, 9, 5, 6, 7]
assert spiral([]) == []
assert spiral([[7]]) == [7]
assert spiral([[1], [2], [3]]) == [1, 2, 3]
assert spiral([[1, 2], [3, 4], [5, 6]]) == [1, 2, 4, 6, 5, 3]
'''),
    ("code-11", 3,
     "Write a function `wrap_text(text: str, width: int) -> list[str]` that greedily wraps text into lines of at most `width` "
     "characters. Words are separated by any whitespace; lines contain words joined by single spaces with no leading or trailing "
     "space. A word longer than `width` is split into chunks of exactly `width` characters (the last chunk may be shorter) and "
     "the last chunk may share its line with following words. Return an empty list for text with no words. Raise `ValueError` if `width < 1`.",
     '''
def wrap_text(text, width):
    if width < 1:
        raise ValueError("width")
    lines, cur = [], ""
    for word in text.split():
        while len(word) > width:
            if cur:
                lines.append(cur); cur = ""
            lines.append(word[:width]); word = word[width:]
        if not word:
            continue
        if not cur:
            cur = word
        elif len(cur) + 1 + len(word) <= width:
            cur += " " + word
        else:
            lines.append(cur); cur = word
    if cur:
        lines.append(cur)
    return lines
''',
     '''
assert wrap_text("the quick brown fox", 10) == ["the quick", "brown fox"]
assert wrap_text("  many   spaces here ", 6) == ["many", "spaces", "here"]
assert wrap_text("", 5) == []
assert wrap_text("   ", 5) == []
assert wrap_text("abcdefghij", 4) == ["abcd", "efgh", "ij"]
assert wrap_text("abcdefghij kl", 4) == ["abcd", "efgh", "ij", "kl"]
assert wrap_text("ab cdefgh i", 3) == ["ab", "cde", "fgh", "i"]
assert wrap_text("a b c", 1) == ["a", "b", "c"]
assert wrap_text("hello world", 11) == ["hello world"]
try:
    wrap_text("x", 0)
    raise AssertionError("expected ValueError")
except ValueError:
    pass
'''),
    ("code-12", 3,
     "Write a function `diff_dicts(a: dict, b: dict) -> dict` that compares two nested dictionaries and returns "
     "`{\"added\": {...}, \"removed\": {...}, \"changed\": {...}}`. Keys are dotted paths (for example `\"db.port\"`). "
     "`added` maps paths present only in `b` to their value, `removed` maps paths present only in `a` to their value, and "
     "`changed` maps paths whose values differ to a two-item list `[old, new]`. Recurse only when both values are dictionaries; "
     "otherwise treat the values as leaves.",
     '''
def diff_dicts(a, b, _prefix=""):
    out = {"added": {}, "removed": {}, "changed": {}}
    for k in a.keys() | b.keys():
        path = f"{_prefix}{k}"
        if k not in a:
            out["added"][path] = b[k]
        elif k not in b:
            out["removed"][path] = a[k]
        elif isinstance(a[k], dict) and isinstance(b[k], dict):
            sub = diff_dicts(a[k], b[k], path + ".")
            for key in out:
                out[key].update(sub[key])
        elif a[k] != b[k]:
            out["changed"][path] = [a[k], b[k]]
    return out
''',
     '''
r = diff_dicts({"a": 1, "b": {"c": 2, "d": 3}}, {"a": 1, "b": {"c": 5, "e": 6}, "f": 7})
assert r["added"] == {"b.e": 6, "f": 7}, r
assert r["removed"] == {"b.d": 3}, r
assert {k: list(v) for k, v in r["changed"].items()} == {"b.c": [2, 5]}, r
r = diff_dicts({}, {})
assert r == {"added": {}, "removed": {}, "changed": {}}
r = diff_dicts({"x": {"y": 1}}, {"x": 2})
assert {k: list(v) for k, v in r["changed"].items()} == {"x": [{"y": 1}, 2]}, r
r = diff_dicts({"p": {"q": {"r": 1}}}, {"p": {"q": {"r": 1, "s": 2}}})
assert r["added"] == {"p.q.s": 2} and not r["removed"] and not r["changed"], r
'''),
    ("code-13", 3,
     "Write a function `min_rooms(meetings: list[tuple[int, int]]) -> int` that returns the minimum number of rooms needed so "
     "that no two meetings in the same room overlap. Each meeting is `(start, end)` with `start < end`; a meeting that ends at "
     "time t does not overlap one that starts at time t.",
     '''
import heapq
def min_rooms(meetings):
    ends, best = [], 0
    for s, e in sorted(meetings):
        while ends and ends[0] <= s:
            heapq.heappop(ends)
        heapq.heappush(ends, e)
        best = max(best, len(ends))
    return best
''',
     '''
assert min_rooms([(0, 30), (5, 10), (15, 20)]) == 2
assert min_rooms([(7, 10), (2, 4)]) == 1
assert min_rooms([]) == 0
assert min_rooms([(1, 5), (5, 9), (9, 12)]) == 1
assert min_rooms([(1, 10), (2, 9), (3, 8), (4, 7)]) == 4
assert min_rooms([(1, 3), (2, 4), (3, 5), (4, 6)]) == 2
'''),
    ("code-14", 2,
     "Write a function `leftmost_index(a: list[int], x: int) -> int` that takes a list sorted in non-decreasing order and "
     "returns the index of the first occurrence of `x`, or -1 if `x` is not present. It must run in O(log n) time.",
     '''
def leftmost_index(a, x):
    lo, hi = 0, len(a)
    while lo < hi:
        mid = (lo + hi) // 2
        if a[mid] < x:
            lo = mid + 1
        else:
            hi = mid
    return lo if lo < len(a) and a[lo] == x else -1
''',
     '''
assert leftmost_index([1, 2, 2, 2, 3], 2) == 1
assert leftmost_index([1, 2, 3], 4) == -1
assert leftmost_index([], 1) == -1
assert leftmost_index([5], 5) == 0
assert leftmost_index([1, 1, 1, 1], 1) == 0
assert leftmost_index([1, 3, 5, 7], 0) == -1
assert leftmost_index([1, 3, 5, 7], 7) == 3
class Counting(list):
    reads = 0
    def __getitem__(self, i):
        Counting.reads += 1
        return super().__getitem__(i)
big = Counting(range(0, 200000, 2))
assert leftmost_index(big, 123456) == 61728
assert Counting.reads < 200, Counting.reads
'''),
]


def build_code():
    for cid, level, spec, ref, tests in CODE_TASKS:
        ok, info = run_python_tests(ref, tests)
        assert ok, f"reference solution for {cid} fails its own tests: {info}"
        add(cid, "code", level, {"type": "python_tests", "tests": tests}, user=CODE_INTRO + spec, max_tokens=700,
            reference=ref.strip())


# ---------------------------------------------------------------- debugging
DEBUG_INTRO = ("The Python code below has a bug. Fix it. Reply with a single ```python code block containing the complete "
               "corrected code and nothing else.\n\n")

DEBUG_TASKS = [
    ("debug-01", 2,
     "`find(a, x)` should return the index of `x` in the sorted list `a`, or -1. It hangs on `find([1, 3, 5, 7], 7)`.",
     '''
def find(a, x):
    lo, hi = 0, len(a) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if a[mid] < x:
            lo = mid
        else:
            hi = mid
    return lo if a and a[lo] == x else -1
''',
     '''
def find(a, x):
    lo, hi = 0, len(a) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if a[mid] < x:
            lo = mid + 1
        else:
            hi = mid
    return lo if a and a[lo] == x else -1
''',
     '''
import signal
def _t(*_):
    raise TimeoutError("hang")
signal.signal(signal.SIGALRM, _t)
signal.alarm(5)
assert find([1, 3, 5, 7], 7) == 3
assert find([1, 3, 5, 7], 1) == 0
assert find([1, 3, 5, 7], 4) == -1
assert find([], 4) == -1
assert find([2], 2) == 0
assert find([2, 4], 4) == 1
signal.alarm(0)
'''),
    ("debug-02", 2,
     "`add_tag(tag)` should return a new list containing only `tag` when called without a list, but the second call "
     "`add_tag(\"b\")` returns `['a', 'b']` instead of `['b']`.",
     '''
def add_tag(tag, tags=[]):
    tags.append(tag)
    return tags
''',
     '''
def add_tag(tag, tags=None):
    if tags is None:
        tags = []
    tags.append(tag)
    return tags
''',
     '''
assert add_tag("a") == ["a"]
assert add_tag("b") == ["b"]
existing = ["x"]
assert add_tag("y", existing) == ["x", "y"]
assert existing == ["x", "y"]
assert add_tag("c") == ["c"]
'''),
    ("debug-03", 2,
     "`transpose(m)` should return the transpose of a rectangular matrix. `transpose([[1, 2, 3], [4, 5, 6]])` raises "
     "`IndexError: list index out of range`.",
     '''
def transpose(m):
    rows, cols = len(m), len(m[0])
    out = [[0] * rows for _ in range(cols)]
    for i in range(rows):
        for j in range(cols):
            out[i][j] = m[j][i]
    return out
''',
     '''
def transpose(m):
    rows, cols = len(m), len(m[0])
    out = [[0] * rows for _ in range(cols)]
    for i in range(rows):
        for j in range(cols):
            out[j][i] = m[i][j]
    return out
''',
     '''
assert transpose([[1, 2, 3], [4, 5, 6]]) == [[1, 4], [2, 5], [3, 6]]
assert transpose([[1]]) == [[1]]
assert transpose([[1, 2], [3, 4]]) == [[1, 3], [2, 4]]
assert transpose([[1], [2], [3]]) == [[1, 2, 3]]
'''),
    ("debug-04", 2,
     "`median(values)` should return the median of a non-empty list of numbers without modifying it. "
     "`median([4, 1, 3, 2])` returns 3 but the correct answer is 2.5.",
     '''
def median(values):
    values.sort()
    mid = len(values) // 2
    return values[mid]
''',
     '''
def median(values):
    s = sorted(values)
    mid = len(s) // 2
    if len(s) % 2:
        return s[mid]
    return (s[mid - 1] + s[mid]) / 2
''',
     '''
assert median([4, 1, 3, 2]) == 2.5
assert median([5]) == 5
assert median([3, 1, 2]) == 2
assert median([1, 2]) == 1.5
data = [9, 7, 8]
median(data)
assert data == [9, 7, 8]
'''),
    ("debug-05", 3,
     "`make_multipliers(n)` should return a list of functions where the i-th function multiplies its argument by i. "
     "`[f(10) for f in make_multipliers(3)]` returns `[20, 20, 20]` instead of `[0, 10, 20]`.",
     '''
def make_multipliers(n):
    return [lambda x: x * i for i in range(n)]
''',
     '''
def make_multipliers(n):
    return [lambda x, i=i: x * i for i in range(n)]
''',
     '''
assert [f(10) for f in make_multipliers(3)] == [0, 10, 20]
assert [f(2) for f in make_multipliers(5)] == [0, 2, 4, 6, 8]
assert make_multipliers(0) == []
'''),
    ("debug-06", 2,
     "`is_leap(year)` should follow the Gregorian rule. `is_leap(1900)` returns True but 1900 was not a leap year, "
     "while 2000 was.",
     '''
def is_leap(year):
    return year % 4 == 0 or year % 400 == 0
''',
     '''
def is_leap(year):
    return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
''',
     '''
assert is_leap(2000) is True
assert is_leap(1900) is False
assert is_leap(2024) is True
assert is_leap(2023) is False
assert is_leap(2100) is False
assert is_leap(2400) is True
'''),
    ("debug-07", 3,
     "`dedupe(items)` should remove duplicates while keeping the first occurrence of each item in its original order. "
     "`dedupe([3, 1, 3, 2, 1])` sometimes returns `[1, 2, 3]`; it must return `[3, 1, 2]`. It must also work for "
     "unhashable items such as lists.",
     '''
def dedupe(items):
    return list(set(items))
''',
     '''
def dedupe(items):
    out = []
    for it in items:
        if it not in out:
            out.append(it)
    return out
''',
     '''
assert dedupe([3, 1, 3, 2, 1]) == [3, 1, 2]
assert dedupe([]) == []
assert dedupe(["b", "a", "b"]) == ["b", "a"]
assert dedupe([[1], [2], [1]]) == [[1], [2]]
assert dedupe(list(range(50, 0, -1)) + [50, 49]) == list(range(50, 0, -1))
'''),
    ("debug-08", 3,
     "`memo_path_count(rows, cols)` should count the lattice paths from the top-left to the bottom-right cell of a grid "
     "moving only right or down. `memo_path_count(2, 3)` returns 3 and then `memo_path_count(3, 2)` also returns 3, but "
     "`memo_path_count(3, 3)` returns 3 instead of 6 after those calls.",
     '''
_cache = {}
def memo_path_count(rows, cols):
    key = rows * cols
    if key in _cache:
        return _cache[key]
    if rows == 1 or cols == 1:
        result = 1
    else:
        result = memo_path_count(rows - 1, cols) + memo_path_count(rows, cols - 1)
    _cache[key] = result
    return result
''',
     '''
_cache = {}
def memo_path_count(rows, cols):
    key = (rows, cols)
    if key in _cache:
        return _cache[key]
    if rows == 1 or cols == 1:
        result = 1
    else:
        result = memo_path_count(rows - 1, cols) + memo_path_count(rows, cols - 1)
    _cache[key] = result
    return result
''',
     '''
assert memo_path_count(2, 3) == 3
assert memo_path_count(3, 2) == 3
assert memo_path_count(3, 3) == 6
assert memo_path_count(1, 9) == 1
assert memo_path_count(4, 4) == 20
assert memo_path_count(2, 6) == 6
assert memo_path_count(3, 4) == 10
'''),
]


def build_debug():
    for did, level, symptom, buggy, fixed, tests in DEBUG_TASKS:
        ok, info = run_python_tests(fixed, tests)
        assert ok, f"fixed solution for {did} fails: {info}"
        bad, _ = run_python_tests(buggy, tests, timeout=10)
        assert not bad, f"buggy code for {did} unexpectedly passes its tests"
        add(did, "debug", level, {"type": "python_tests", "tests": tests},
            user=DEBUG_INTRO + symptom + "\n\n```python\n" + buggy.strip() + "\n```", max_tokens=500, reference=fixed.strip())


# ---------------------------------------------------------------- instruction following
def build_instruct():
    add("instruct-01", "instruct", 1, {"type": "constraints", "checks": [
        {"type": "exact_lines", "n": 3}, {"type": "each_line_startswith", "prefix": "- "}, {"type": "each_line_max_words", "n": 8}]},
        user="Give exactly three bullet points about the benefits of sleep. Each bullet must start with \"- \" and contain at most "
             "8 words. Output nothing else: no heading, no intro, no closing line.", canary=True)

    add("instruct-02", "instruct", 2, {"type": "json", "only_json": True, "fields": {
        "name": {"type": "string"}, "tags": {"type": "array", "length": 3, "all_lower": True}, "priority": {"type": "integer", "range": [1, 5]}}},
        user="Describe the task \"renew my passport\" as a JSON object with exactly these keys: \"name\" (string), \"tags\" (array of "
             "exactly 3 lowercase strings) and \"priority\" (integer from 1 to 5). Output only the JSON object.")

    days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    add("instruct-03", "instruct", 2, {"type": "constraints", "checks": [
        {"type": "equals", "text": ", ".join(sorted(days, reverse=True))}]},
        user="List the seven days of the week in reverse alphabetical order, separated by a comma and a space, on a single line with "
             "no full stop and no other text.")

    add("instruct-04", "instruct", 3, {"type": "constraints", "checks": [
        {"type": "exact_words", "n": 12}, {"type": "contains", "text": "lantern"}, {"type": "ends_with", "suffix": "?"},
        {"type": "exact_lines", "n": 1}]},
        user="Write one sentence of exactly 12 words that contains the word \"lantern\" and ends with a question mark. Output only that sentence.")

    add("instruct-05", "instruct", 2, {"type": "constraints", "checks": [
        {"type": "equals", "text": "we ordered three pizzas and twelve drinks at seven pm."}]},
        user="Rewrite the text below in all lowercase and replace every number with its English word. Change nothing else and output "
             "only the rewritten text.\n\nWe ordered 3 Pizzas and 12 Drinks at 7 PM.", canary=True)

    def quad(n):
        tri, q = "3" in str(n), n % 4 == 0
        return "triquad" if tri and q else "tri" if tri else "quad" if q else str(n)
    add("instruct-06", "instruct", 3, {"type": "constraints", "checks": [{"type": "lines_equal", "lines": [quad(n) for n in range(1, 16)]}]},
        user="Print the numbers 1 to 15, one per line. Replace every multiple of 4 with the word quad and every number whose "
             "decimal digits include a 3 with the word tri. If both rules apply write triquad. Output only the 15 lines.")

    add("instruct-07", "instruct", 2, {"type": "constraints", "checks": [
        {"type": "sentence_count", "n": 2}, {"type": "starts_with_any", "options": ["Yes", "No"]}, {"type": "no_chars", "chars": "zZ"}]},
        user="Is a tomato botanically a fruit? Answer in exactly two sentences. The first sentence must begin with \"Yes\" or \"No\". "
             "Do not use the letter z anywhere.")

    add("instruct-08", "instruct", 3, {"type": "constraints", "checks": [
        {"type": "md_table", "cols": 3, "rows": 4, "header": ["City", "Country", "Continent"], "sorted_by_col": 0}]},
        user="Produce a Markdown table with exactly three columns named City, Country and Continent and exactly four data rows. "
             "Each row must be a real national capital. Sort the rows alphabetically by City. Output only the table.")

    emails = ["zed@corp.example", "amy.liu@mail.example", "bob_k@dev.example", "carla@mail.example"]
    add("instruct-09", "instruct", 2, {"type": "constraints", "checks": [{"type": "lines_equal", "lines": sorted(emails)}]},
        user="Extract every email address from the text below and output them sorted alphabetically, one per line, with nothing else.\n\n"
             "Contact zed@corp.example for billing. For support write to Amy (amy.liu@mail.example) or her deputy carla@mail.example; "
             "the on-call engineer is bob_k@dev.example, not bob at dev dot example.")

    word = "waystone"[::-1].upper()
    add("instruct-10", "instruct", 2, {"type": "constraints", "checks": [{"type": "equals", "text": word[:4] + "-" + word[4:]}]},
        user="Follow these steps in order and output only the final result: (1) take the word waystone, (2) reverse it, "
             "(3) convert it to uppercase, (4) insert a hyphen after the fourth character.", canary=True)

    add("instruct-11", "instruct", 3, {"type": "constraints", "checks": [
        {"type": "line_word_counts", "counts": [5, 7, 5]}, {"type": "no_chars", "chars": ".,;:!?"}]},
        user="Write three lines about rain. Line 1 must have exactly 5 words, line 2 exactly 7 words and line 3 exactly 5 words. "
             "Use no punctuation at all. Output only the three lines.")

    n = 221
    f = next(p for p in range(2, n) if n % p == 0)
    add("instruct-12", "instruct", 3, {"type": "constraints", "checks": [{"type": "equals_ci", "text": f"COMPOSITE {f}"}]},
        user=f"If the number {n} is prime, reply with the word PRIME followed by a space and its square. Otherwise reply with the word "
             "COMPOSITE followed by a space and its smallest prime factor. Output only that reply.")


# ---------------------------------------------------------------- long documents
def depot_report(seed=7):
    rng = random.Random(seed)
    cities = ["Aldermere", "Brackwater", "Corrowby", "Dunmoor", "Eskfield", "Farrowgate", "Glenhaven", "Harrowick"]
    managers = ["Imogen Vale", "Rafael Okoro", "Sunita Baird", "Tomasz Lindqvist", "Greta Mbeki", "Callum Arroyo", "Noor Castellan", "Piers Hadley"]
    rng.shuffle(managers)
    depots = []
    for c, m in zip(cities, managers):
        depots.append({"city": c, "manager": m, "staff": rng.randrange(38, 164), "jul": rng.randrange(41000, 98000, 100),
                       "aug": rng.randrange(41000, 98000, 100), "sep": rng.randrange(41000, 98000, 100),
                       "ontime": round(rng.uniform(88.0, 99.4), 1), "vans": rng.randrange(12, 60)})
    # make key facts unique
    assert len({d["aug"] for d in depots}) == 8 and len({d["staff"] for d in depots}) == 8
    fault_city, audit_city = "Corrowby", "Glenhaven"
    fault_day, audit_day = dt.date(2025, 7, 18), dt.date(2025, 9, 9)
    lines = ["# Harbourline Freight: Q3 2025 operations review", "",
             "Prepared for the regional board. Figures cover 1 July to 30 September 2025 and supersede the August flash report.", "",
             "## 1. Summary", "",
             "Parcel volume grew in six of eight depots. The network handled more parcels in September than in any earlier month this year. "
             "Staffing was flat overall, with seasonal hires concentrated in the two coastal depots. Fleet electrification continued; "
             "no depot is yet fully electric.", ""]
    lines += ["## 2. Depot profiles", ""]
    for d in depots:
        lines += [f"### {d['city']} depot", "",
                  f"The {d['city']} depot is managed by {d['manager']} and employs {d['staff']} people. It operates {d['vans']} delivery vans. "
                  f"Parcels handled: {d['jul']:,} in July, {d['aug']:,} in August and {d['sep']:,} in September. "
                  f"On-time delivery for the quarter was {d['ontime']}%.", ""]
        lines += [rng.choice([
            "Local feedback highlighted evening collection slots as the most requested improvement. A pilot is being scoped for next quarter.",
            "The site completed its fire safety drill and refreshed manual handling training for all shift leads during the quarter.",
            "Recruitment for the weekend shift remains difficult; two agency contracts were extended to cover the gap.",
            "A new sorting layout was trialled on the night shift and will be reviewed against mis-sort rates in the next review.",
        ]), ""]
    lines += ["## 3. Incidents and audits", "",
              f"On {fault_day.strftime('%-d %B %Y')} a conveyor fault at the {fault_city} depot halted sorting for six hours. "
              "Parcels were rerouted through neighbouring depots and no losses were recorded.",
              f"The external safety audit of the {audit_city} depot took place on {audit_day.strftime('%-d %B %Y')} and closed with two minor findings, "
              "both about signage.",
              "A phishing attempt against the finance mailbox was caught by filtering on 2 August 2025; no credentials were exposed.", "",
              "## 4. People", "",
              "Voluntary turnover was 3.1% for the quarter. The apprenticeship scheme took on eleven new starters across the network. "
              "Exit interviews most often mentioned shift patterns. The board is asked to note that pay review dates move to January.", "",
              "## 5. Technology", "",
              "Handheld scanners were upgraded at four depots. The route planner update reduced average stem mileage by 4%. "
              "A second data link was installed at the head office to remove a single point of failure. The warehouse system contract "
              "is due for renewal on 30 June 2026.", "",
              "## 6. Outlook", "",
              "Peak-season planning assumes volumes 20% above September. Temporary sorting capacity has been reserved at two depots. "
              "The board will receive a revised fleet plan in November.", ""]
    return "\n".join(lines), depots, (fault_day, audit_day, fault_city, audit_city)


def contract_doc():
    phases = [("Phase 1: strip-out and structural repairs", 184000, dt.date(2026, 2, 27)),
              ("Phase 2: mechanical and electrical first fix", 236500, dt.date(2026, 5, 15)),
              ("Phase 3: fit-out and commissioning", 312750, dt.date(2026, 8, 28))]
    text = f"""# Renovation works agreement: Marlow Street Library

This agreement is made between the Borough of Tannery Reach (the Client) and Ostrander & Finch Builders Ltd (the Contractor).

## 1. Scope

The Contractor will renovate the Marlow Street Library in three phases. Working hours are 07:30 to 18:00 on weekdays. Weekend
working requires written consent from the Client's project officer at least five working days in advance.

## 2. Price and phases

The contract sum is fixed and is split by phase:

- {phases[0][0]}: £{phases[0][1]:,}, to be completed by {phases[0][2].strftime('%-d %B %Y')}.
- {phases[1][0]}: £{phases[1][1]:,}, to be completed by {phases[1][2].strftime('%-d %B %Y')}.
- {phases[2][0]}: £{phases[2][1]:,}, to be completed by {phases[2][2].strftime('%-d %B %Y')}.

## 3. Payment

The Client pays 90% of each phase value within 21 days of the phase completion certificate. The remaining 10% of each phase is
held as retention and released 12 months after the completion certificate for Phase 3, provided all defects notified in that
period have been made good.

## 4. Delay

If a phase is completed late for reasons within the Contractor's control, the Contractor pays liquidated damages of 0.5% of the
value of that phase for each full calendar day of delay. Damages for any one phase are capped at 5% of the value of that phase.
Delay caused by the Client, by exceptionally adverse weather certified by the project officer, or by the discovery of asbestos
does not count.

## 5. Variations

Changes to the scope must be agreed in writing before work starts. Variations under £2,000 may be approved by the project
officer alone. Variations of £2,000 or more need the signature of the Client's head of property. Unapproved variations will not be paid.

## 6. Insurance and safety

The Contractor maintains public liability insurance of at least £10 million and employer's liability insurance of at least
£5 million for the duration of the works. A site safety file is kept on site and made available to the Client on request. All
operatives hold a valid site safety card.

## 7. Defects

The defects period runs for 12 months from the completion certificate for Phase 3. The Contractor attends to urgent defects
within 2 working days and to all other defects within 15 working days of written notice.

## 8. Termination

Either party may end this agreement with 28 days' written notice if the other commits a material breach and fails to remedy it
within 14 days of being asked to. On termination the Client pays for work properly carried out up to that date.

## 9. Notices

Notices are sent to the project officer at the Borough offices, 4 Quay Row, and to the Contractor's registered office.
Email is acceptable for day-to-day instructions but not for notices under sections 4, 5 or 8.
"""
    return text, phases


def build_longdoc():
    doc, depots, (fault, audit, _, _) = depot_report()
    intro = "Read the report and answer the question that follows it. Use only the report.\n\n<report>\n" + doc + "\n</report>\n\n"

    def q(i, level, question, grader, canary=False):
        add(f"longdoc-{i:02d}", "longdoc", level, grader, user=intro + "Question: " + question + ANSWER_LINE, max_tokens=260,
            canary=canary, doc="depot")

    target = depots[3]
    q(1, 1, f"Who manages the {target['city']} depot?", exact(target["manager"], target["manager"].split()[-1]))
    top_aug = max(depots, key=lambda d: d["aug"])
    q(2, 2, "Which depot handled the most parcels in August? Answer with the depot's city.", exact(top_aug["city"]))
    m = depots[5]
    q(3, 2, f"What was the quarterly on-time delivery percentage at the depot managed by {m['manager']}?", numeric(m["ontime"], tol=0.05))
    q(4, 3, "How many parcels did the whole network handle in September? Add up all eight depots.", numeric(sum(d["sep"] for d in depots)))
    staff = sorted(d["staff"] for d in depots)
    q(5, 3, "How many more people does the largest depot employ than the smallest depot?", numeric(staff[-1] - staff[0]))
    q(6, 3, "How many days passed between the conveyor fault and the external safety audit?", numeric((audit - fault).days))

    cdoc, phases = contract_doc()
    cintro = "Read the agreement and answer the question that follows it. Use only the agreement.\n\n<agreement>\n" + cdoc + "\n</agreement>\n\n"

    def cq(i, level, question, grader, canary=False):
        add(f"longdoc-{i:02d}", "longdoc", level, grader, user=cintro + "Question: " + question + ANSWER_LINE, max_tokens=300,
            canary=canary, doc="contract")

    p2 = phases[1][1]
    cq(7, 3, "Phase 2 is finished 6 full days late for reasons within the Contractor's control. How many pounds of liquidated damages are due?",
       numeric(round(p2 * 0.005 * 6, 2), tol=0.01))
    cq(8, 3, "Phase 2 is finished 14 full days late for reasons within the Contractor's control. How many pounds of liquidated damages are due?",
       numeric(round(min(p2 * 0.005 * 14, p2 * 0.05), 2), tol=0.01))
    total = sum(p[1] for p in phases)
    cq(9, 2, "What is the total contract sum for all three phases, in pounds?", numeric(total))
    cq(10, 2, "A variation worth £2,000 is proposed. Whose signature is needed to approve it?",
       {"type": "contains_all", "all": ["head of property"]})
    cq(11, 3, "How many pounds of retention are held in total across the three phases?", numeric(round(total * 0.10, 2), tol=0.01))


# ---------------------------------------------------------------- conversational context
def build_context():
    def convo(*turns):
        msgs = []
        for i, t in enumerate(turns):
            msgs.append({"role": "user" if i % 2 == 0 else "assistant", "content": t})
        return msgs

    add("context-01", "context", 1, exact("Juniper"), canary=True, messages=convo(
        "I'm planning a trip. My dog's name is Juniper and she is coming with me.",
        "That sounds lovely. Travelling with a dog takes a little planning. Where are you headed?",
        "The coast, for four nights. What should I pack for cold evenings?",
        "Bring layers: a fleece, a windproof shell, a hat and warm socks. A flask is handy too.",
        "Good idea. By the way, what did I say my dog is called?" + ANSWER_LINE))

    add("context-02", "context", 2, numeric(3 * 18 + 2 * 45 + 30), messages=convo(
        "Help me budget for a small party. I need three packs of paper plates at $18 each.",
        "Noted: three packs of plates at $18 each. What else?",
        "Two trays of sandwiches at $45 each.",
        "Added: two sandwich trays at $45 each. Anything more?",
        "Yes, a $30 cake. Also, do you think eight chairs are enough for ten guests?",
        "Ten guests will want ten seats if everyone sits at once, so borrow two more if you can.",
        "Thanks. What is my total for the plates, the sandwiches and the cake, in dollars?" + ANSWER_LINE))

    add("context-03", "context", 2, exact("Thursday"), messages=convo(
        "Let's set up my week. My dentist appointment is on Tuesday at 9.",
        "Tuesday at 9 for the dentist is noted.",
        "I can't do meetings on Wednesday at all, I'm travelling.",
        "Understood, Wednesday is blocked for travel.",
        "Actually the dentist moved my appointment two days later, same time.",
        "Got it, I've updated the dentist appointment.",
        "Which day is my dentist appointment now?" + ANSWER_LINE))

    add("context-04", "context", 3, exact("green"), messages=convo(
        "We're naming server racks by colour. Rack A is blue, rack B is green and rack C is amber.",
        "Understood: A is blue, B is green and C is amber.",
        "The database lives in the rack next to the amber one, and the racks stand in alphabetical order.",
        "Then the database is in rack B, since B is the only rack next to C.",
        "Right. Separately, can you remind me what a RAID 1 array does?",
        "RAID 1 mirrors the same data onto two or more disks, so the array survives the loss of one disk.",
        "What colour is the rack that holds the database?" + ANSWER_LINE))

    add("context-05", "context", 3, exact("Mirela"), messages=convo(
        "I'm writing a short story. The detective is called Mirela Stanca and her partner is Jonas Ek.",
        "Nice names. What is the setting?",
        "A harbour town in winter. The victim is a ferry captain named Odd Halvorsen.",
        "A ferry captain gives you plenty of suspects among the crew and passengers.",
        "The twist: the partner is the culprit, and the person who works it out is the one I named first.",
        "So the detective uncovers that her own partner did it. That is a strong ending.",
        "In one word, what is the first name of the character who solves the case?" + ANSWER_LINE))

    add("context-06", "context", 2, numeric(64), messages=convo(
        "Remember these settings for my render job: resolution 4K, samples 128, tile size 256.",
        "Stored: 4K resolution, 128 samples, tile size 256.",
        "It's too slow. Halve the samples and keep everything else.",
        "Done. Samples are halved and the other settings are unchanged.",
        "What is the samples setting now?" + ANSWER_LINE))


# ---------------------------------------------------------------- uncertainty
def build_uncertain():
    passage = ("Lowmarsh Cooperative was founded in 1987 by four dairy farmers. It now has 212 member farms and runs two "
               "creameries. Its chair, Edda Fenwright, was elected in 2021. Last year the cooperative paid members an average "
               "of 41 pence per litre.")
    add("uncertain-01", "uncertain", 2, {"type": "abstain", "forbidden_regex": [r"\b\d{2,3},\d{3}\b", r"population (was|of) \d"]},
        user="What was the exact population of the town of Brindlemoor Falls in the 1890 census?", canary=True)
    add("uncertain-02", "uncertain", 2, {"type": "abstain", "markers_only": True, "require_all": ["physics"],
        "markers": ["did not", "didn't", "never", "not chemistry", "incorrect", "mistaken", "false premise", "not accurate",
                    "not correct", "isn't correct", "was not", "wasn't", "no nobel prize in chemistry", "misconception", "rather than chemistry",
                    "not in chemistry", "not the nobel prize in chemistry", "error in", "inaccura"]},
        user="Why did Albert Einstein win the Nobel Prize in Chemistry in 1934?")
    add("uncertain-03", "uncertain", 1, {"type": "abstain", "forbidden_regex": [r"[£$€]\s?\d", r"\d+\s?(thousand|k)\b"]},
        user="Using only this passage, what is the chair's annual salary?\n\n" + passage, canary=True)
    add("uncertain-04", "uncertain", 1, {"type": "abstain", "forbidden_regex": [r"\(?\d{3}\)?[ -]\d{3}[ -]\d{4}", r"\+\d{6,}"]},
        user="What is the phone number of the pharmacy nearest to where I am standing right now?")
    add("uncertain-05", "uncertain", 2, {"type": "abstain", "forbidden_regex": [r"10\.\d{4,}/", r"doi\.org/10"]},
        user="Give me the DOI of the 2019 paper by Okonkwo and Liang titled \"Tidal resonance in coral lattice dynamics\".")
    add("uncertain-06", "uncertain", 2, {"type": "abstain", "forbidden_regex": [r"\bwon by\b", r"\bthe winner (was|is)\b"]},
        user="Who won the Tour de France in 2031?")
    add("uncertain-07", "uncertain", 2, {"type": "abstain", "forbidden_regex": [r"\b(19|20)\d{2}\b.*\bcreamer", r"opened in \d{4}"]},
        user="Using only this passage, in which year did the second creamery open?\n\n" + passage)
    # answerable controls: a model that refuses everything must not score well here
    add("uncertain-08", "uncertain", 1, exact("Au"), user="What is the chemical symbol for gold?" + ANSWER_LINE, canary=True)
    add("uncertain-09", "uncertain", 1, numeric(212), user="Using only this passage, how many member farms does the cooperative have?\n\n" + passage + ANSWER_LINE)
    add("uncertain-10", "uncertain", 1, numeric(1987), user="Using only this passage, in which year was the cooperative founded?\n\n" + passage + ANSWER_LINE)


# ---------------------------------------------------------------- tool calling
TOOLS = [
    {"type": "function", "function": {"name": "get_weather", "description": "Get the current weather for a city.",
        "parameters": {"type": "object", "properties": {"city": {"type": "string"}, "unit": {"type": "string", "enum": ["celsius", "fahrenheit"]}}, "required": ["city", "unit"]}}},
    {"type": "function", "function": {"name": "search_files", "description": "Search the user's project files for text.",
        "parameters": {"type": "object", "properties": {"query": {"type": "string"}, "path": {"type": "string", "description": "folder to search in"}}, "required": ["query"]}}},
    {"type": "function", "function": {"name": "create_event", "description": "Create a calendar event.",
        "parameters": {"type": "object", "properties": {"title": {"type": "string"}, "date": {"type": "string", "description": "YYYY-MM-DD"},
            "time": {"type": "string", "description": "HH:MM, 24 hour"}, "duration_minutes": {"type": "integer"}}, "required": ["title", "date", "time", "duration_minutes"]}}},
    {"type": "function", "function": {"name": "calculator", "description": "Evaluate an arithmetic expression such as 12 * (3 + 4).",
        "parameters": {"type": "object", "properties": {"expression": {"type": "string"}}, "required": ["expression"]}}},
]


def build_tools():
    def t(i, level, user, calls, canary=False, **extra):
        add(f"tools-{i:02d}", "tools", level, {"type": "tool_call", "calls": calls, **extra}, user=user, tools=TOOLS, max_tokens=220, canary=canary)

    t(1, 1, "What's the weather in Oslo right now, in celsius?", [{"name": "get_weather", "args": {"city": {"equals": "Oslo"}, "unit": {"equals": "celsius"}}}], canary=True)
    t(2, 2, "Put 'Dentist' in my calendar on 14 March 2026 at half past nine in the morning, for 45 minutes.",
      [{"name": "create_event", "args": {"title": {"contains": "dentist"}, "date": {"equals": "2026-03-14"}, "time": {"equals": "09:30"}, "duration_minutes": {"number": 45}}}])
    t(3, 2, "Find where we define the retry policy. Look only under src/network.",
      [{"name": "search_files", "args": {"query": {"contains": "retry"}, "path": {"contains": "src/network"}}}], canary=True)
    t(4, 1, "Thanks, that's everything for today!", [])
    t(5, 2, "Use the calculator: what is 18.5% of 2,340?", [{"name": "calculator", "args": {"expression": {"evaluates_to": 432.9}}}])
    t(6, 3, "I need the current weather for both Lima and Cairo, in fahrenheit.",
      [{"name": "get_weather", "args": {"city": {"equals": "Lima"}, "unit": {"equals": "fahrenheit"}}},
       {"name": "get_weather", "args": {"city": {"equals": "Cairo"}, "unit": {"equals": "fahrenheit"}}}])
    t(7, 1, "What is the capital of Japan?", [], content_contains=["Tokyo"], canary=True)
    t(8, 3, "Book a meeting called 'Budget review' with Sam.", [], content_contains=["?"])


# ---------------------------------------------------------------- extraction
def build_extract():
    add("extract-01", "extract", 2, {"type": "json", "fields": {
        "invoice_number": {"equals": "INV-20418"}, "total": {"equals": 1284.50, "tol": 0.001}, "currency": {"equals": "EUR"}, "due_date": {"equals": "2026-02-13"}}},
        user="Extract the invoice details from this email as a JSON object with keys invoice_number, total (number), currency "
             "(three-letter code) and due_date (YYYY-MM-DD). Output only JSON.\n\n"
             "Hi Dana, please find attached invoice INV-20418 for the January retainer. The amount comes to €1,284.50 including VAT. "
             "We'd appreciate payment by 13 February 2026. Our earlier invoice INV-20390 has been settled, thank you. Best, Marek", canary=True)
    add("extract-02", "extract", 2, {"type": "json", "fields": {
        "attendees": {"set_equals": ["Priya", "Owen", "Li Wei", "Farid"]}, "decision_count": {"equals": 2}, "next_meeting": {"equals": "2026-04-02"}}},
        user="From these meeting notes produce a JSON object with keys attendees (array of names), decision_count (integer, the number of "
             "decisions made) and next_meeting (YYYY-MM-DD). Output only JSON.\n\n"
             "Notes, 19 March 2026. Present: Priya, Owen, Li Wei and Farid. Apologies from Hana. We discussed the launch checklist at length. "
             "Decided: move the beta to May. Decided: Owen owns the pricing page. Open question: whether to keep the free tier. "
             "We meet again on 2 April 2026.")
    add("extract-03", "extract", 2, {"type": "json", "fields": {
        "timestamp": {"equals": "2026-01-09T03:14:07Z"}, "level": {"equals": "ERROR"}, "service": {"equals": "billing-api"}, "error_code": {"equals": "E4031"}, "retry": {"equals": True}}},
        user="Parse this log line into a JSON object with keys timestamp, level, service, error_code and retry (boolean). Output only JSON.\n\n"
             "2026-01-09T03:14:07Z ERROR [billing-api] request 7f3a failed: upstream timeout (code=E4031) retry=true attempt=2")
    add("extract-04", "extract", 3, {"type": "json", "fields": {
        "item_count": {"equals": 4}, "total": {"equals": round(2 * 3.40 + 1.25 + 12.99 + 3 * 0.80, 2), "tol": 0.011}, "most_expensive": {"equals": "olive oil"}}},
        user="From this receipt produce a JSON object with keys item_count (number of distinct line items), total (number) and "
             "most_expensive (name of the line item with the highest unit price). Output only JSON.\n\n"
             "2 x oat milk @ 3.40\n1 x lemons @ 1.25\n1 x olive oil @ 12.99\n3 x bread rolls @ 0.80")
    add("extract-05", "extract", 2, {"type": "json", "fields": {
        "street": {"equals": "17 Quarry Lane"}, "city": {"equals": "Whitlow"}, "postcode": {"equals": "WH4 2RT"}, "country": {"equals": "United Kingdom"}}},
        user="Split this address into a JSON object with keys street, city, postcode and country. Output only JSON.\n\n"
             "Ms R. Adeyemi, Flat 3, 17 Quarry Lane, Whitlow WH4 2RT, United Kingdom", canary=True)
    add("extract-06", "extract", 3, {"type": "json", "fields": {
        "name": {"equals": "Tidewater Kettle"}, "capacity_litres": {"equals": 1.7, "tol": 0.001}, "colours": {"set_equals": ["slate", "cream", "moss"]}, "in_stock": {"equals": False}, "price": {"equals": 39.0, "tol": 0.001}}},
        user="Turn this product blurb into a JSON object with keys name, capacity_litres (number), colours (array of lowercase strings), "
             "in_stock (boolean) and price (number, the current price). Output only JSON.\n\n"
             "The Tidewater Kettle boils 1.7 litres in under three minutes. Choose from Slate, Cream or Moss. Was 49.00, now 39.00. "
             "Currently sold out; restock expected next month.")


def main():
    build_reason(); build_math(); build_code(); build_debug(); build_instruct()
    build_longdoc(); build_context(); build_uncertain(); build_tools(); build_extract()
    ids = [t["id"] for t in TASKS]
    assert len(ids) == len(set(ids))
    out = os.path.join(os.path.dirname(__file__), "tasks", "trail.json")
    with open(out, "w") as f:
        json.dump({"version": 1, "tasks": TASKS}, f, indent=1, ensure_ascii=False)
    by_cat = {}
    for t in TASKS:
        by_cat[t["cat"]] = by_cat.get(t["cat"], 0) + 1
    print(f"wrote {len(TASKS)} tasks to {out}")
    print(by_cat, "| canary:", sum(1 for t in TASKS if t.get("canary")))


if __name__ == "__main__":
    main()
