#!/usr/bin/env python3
"""Builds crates/core/assets/calibration.json: the tasks Waystone runs on a device to
measure the models installed there ("waystone calibrate", Models > Calibrate).

The set is deliberately separate from the Trail evaluation (tasks/trail.json): the planner
learns from these tasks, so scoring it on them would flatter it. Nothing here appears in Trail.

As in Trail, every reference answer is computed or checked here: numeric answers are derived
by code, puzzles are solved by brute force and must have exactly one solution, coding tasks
carry a reference that must pass the tests, and each buggy snippet must fail them.

Each task names the kind of request it stands for. A unit test in the core crate checks that
the classifier files every task under that kind, because results are stored by classified kind.
"""
from __future__ import annotations

import json
import os
import sys
from itertools import permutations

sys.path.insert(0, os.path.dirname(__file__))
from graders import run_python_tests  # noqa: E402

TASKS: list[dict] = []
ANSWER_LINE = "\n\nFinish with one line of the form `Answer: <value>`."


def add(id_, kind, grader, user, tools=None):
    task = {"id": id_, "kind": kind, "messages": [{"role": "user", "content": user}], "grader": grader}
    if tools:
        task["tools"] = tools
    TASKS.append(task)


def numeric(v, tol=0):
    return {"type": "numeric", "answer": v, "tol": tol}


def exact(*answers):
    return {"type": "exact", "answers": list(answers), "contains_ok": True}


# ---------------------------------------------------------------- reasoning
def build_reason():
    # Heights: unique order by brute force.
    people = ["Mara", "Jon", "Tess", "Ines", "Olu"]
    orders = [p for p in permutations(people)  # tallest first
              if p.index("Mara") < p.index("Jon") and p.index("Tess") < p.index("Mara")
              and p.index("Jon") < p.index("Ines") and p.index("Olu") < p.index("Tess")]
    assert len(orders) == 1
    add("reason-01", "reason", exact(orders[0][2]),
        "Five friends compare heights. Mara is taller than Jon but shorter than Tess. Ines is shorter than Jon. "
        "Olu is taller than Tess. Who is the third tallest?" + ANSWER_LINE)

    # One true label.
    def labels(coin):
        return [coin == "A", coin != "B", coin != "A"]
    holders = [c for c in "ABC" if sum(labels(c)) == 1]
    assert holders == ["B"]
    add("reason-02", "reason", exact("B", "box B"),
        "A coin is hidden in exactly one of three boxes, A, B and C. The label on box A reads \"The coin is in this box\". "
        "The label on box B reads \"The coin is not in this box\". The label on box C reads \"The coin is not in box A\". "
        "Exactly one of the three labels is true. Which of the boxes holds the coin?" + ANSWER_LINE)

    # Talks on three days.
    speakers = ["Ada", "Ben", "Cleo"]
    days = ["Monday", "Tuesday", "Wednesday"]
    valid = [p for p in permutations(days)  # p[i] is the day of speakers[i]
             if days.index(p[0]) > days.index(p[2]) and p[1] != "Monday" and p[0] != "Wednesday"]
    assert len(valid) == 1
    add("reason-03", "reason", exact(valid[0][1]),
        "Ada, Ben and Cleo each give one talk, on Monday, Tuesday and Wednesday, one talk per day. Ada speaks after Cleo. "
        "Ben never speaks on Monday. Ada does not speak last. On which day does Ben speak?" + ANSWER_LINE)

    # Seats in a row, left to right.
    guests = ["Hugo", "Iris", "Jade", "Kofi"]
    rows = [p for p in permutations(guests)
            if abs(p.index("Hugo") - p.index("Iris")) == 1 and p.index("Jade") < p.index("Hugo")
            and p.index("Kofi") not in (0, 3) and p.index("Iris") != 3]
    assert len(rows) == 1, rows
    add("reason-04", "reason", exact(rows[0][3]),
        "Hugo, Iris, Jade and Kofi sit in a row of four seats. Hugo sits next to Iris. Jade sits somewhere to the left of Hugo. "
        "Kofi is not at either end. Iris is not in the last seat on the right. Who sits in the last seat on the right?" + ANSWER_LINE)

    add("reason-05", "reason", exact("No"),
        "Assume these two statements are true: every glimmer is a tarn, and some tarns are hollow. "
        "Is it necessarily true that some glimmers are hollow? Answer Yes or No, and explain why in one sentence first." + ANSWER_LINE)

    # Three cups, swaps.
    pos = "left"
    for a, b in [("left", "middle"), ("middle", "right"), ("left", "middle"), ("left", "right")]:
        pos = b if pos == a else a if pos == b else pos
    add("reason-06", "reason", exact(pos),
        "A marble is under the left cup of three cups: left, middle and right. First the left and middle cups swap places. "
        "After that the middle and right cups swap. After that the left and middle cups swap. Last, the left and right cups swap. "
        "Under which position is the marble at the end: left, middle or right?" + ANSWER_LINE)


# ---------------------------------------------------------------- arithmetic
def build_math():
    add("math-01", "math", numeric(3846 * 2597), "Compute 3,846 × 2,597 exactly." + ANSWER_LINE)
    add("math-02", "math", numeric(round(240 * 1.15 * 0.80, 2), tol=0.005),
        "A jacket costs $240. Its price is raised by 15% and then the new price is cut by 20%. "
        "What is the final price in dollars?" + ANSWER_LINE)
    add("math-03", "math", numeric(sum(range(37, 163))),
        "What is the sum of all whole numbers from 37 to 162 inclusive?" + ANSWER_LINE)
    hours = 42 / 28 + 18 / 12
    add("math-04", "math", numeric(round((42 + 18) / hours, 6), tol=0.01),
        "A cyclist rides 42 km at 28 km/h and then 18 km at 12 km/h. "
        "What is her average speed for the whole trip in km/h?" + ANSWER_LINE)
    add("math-05", "math", numeric(round(5000 * 1.04 ** 3, 2), tol=0.005),
        "You invest $5,000 at 4% annual interest, compounded once a year. How much money is in the account "
        "after 3 years, to the nearest cent?" + ANSWER_LINE)
    add("math-06", "math", numeric(pow(7, 22, 13)), "What is the remainder when 7^22 is divided by 13?" + ANSWER_LINE)


# ---------------------------------------------------------------- writing code
CODE_INTRO = ("Write Python 3 code (standard library only). Reply with a single ```python code block containing the "
              "complete solution and nothing else.\n\n")

CODE_TASKS = [
    ("code-01",
     "Write a function `count_vowels(s: str) -> int` that returns how many of the letters a, e, i, o and u the string "
     "contains, counting upper and lower case alike.",
     '''
def count_vowels(s):
    return sum(1 for c in s.lower() if c in "aeiou")
''',
     '''
assert count_vowels("Waystone") == 3
assert count_vowels("") == 0
assert count_vowels("rhythm") == 0
assert count_vowels("AEIOU aeiou") == 10
assert count_vowels("Queueing") == 5
'''),
    ("code-02",
     "Write a function `chunk(items: list, size: int) -> list` that splits `items` into consecutive lists of length `size`. "
     "The last list may be shorter. Raise ValueError when `size` is less than 1. The input list must not be modified.",
     '''
def chunk(items, size):
    if size < 1:
        raise ValueError("size must be at least 1")
    return [items[i:i + size] for i in range(0, len(items), size)]
''',
     '''
assert chunk([1, 2, 3, 4, 5], 2) == [[1, 2], [3, 4], [5]]
assert chunk([], 3) == []
assert chunk([1, 2, 3], 3) == [[1, 2, 3]]
assert chunk([1, 2, 3], 10) == [[1, 2, 3]]
data = list("abcdef")
assert chunk(data, 4) == [["a", "b", "c", "d"], ["e", "f"]] and data == list("abcdef")
try:
    chunk([1], 0)
except ValueError:
    pass
else:
    raise AssertionError("no ValueError for size 0")
'''),
    ("code-03",
     "Write a function `title_case(s: str) -> str`. Words are separated by single spaces. Capitalise the first letter of "
     "every word and make its other letters lower case, except that the words a, an, the, of, and, in stay entirely lower "
     "case unless they are the first word.",
     '''
def title_case(s):
    small = {"a", "an", "the", "of", "and", "in"}
    out = []
    for i, w in enumerate(s.split(" ")):
        lw = w.lower()
        out.append(lw if i > 0 and lw in small else lw[:1].upper() + lw[1:])
    return " ".join(out)
''',
     '''
assert title_case("the lord of the rings") == "The Lord of the Rings"
assert title_case("WAR AND PEACE") == "War and Peace"
assert title_case("a tale of two cities") == "A Tale of Two Cities"
assert title_case("in the heart of the sea") == "In the Heart of the Sea"
assert title_case("dune") == "Dune"
assert title_case("") == ""
'''),
    ("code-04",
     "Write a function `flatten(nested: list) -> list` that returns one flat list with every item of an arbitrarily deeply "
     "nested list, in their original order. Only lists are flattened: strings, tuples and other values are kept as items.",
     '''
def flatten(nested):
    out = []
    for item in nested:
        if isinstance(item, list):
            out.extend(flatten(item))
        else:
            out.append(item)
    return out
''',
     '''
assert flatten([1, [2, [3, [4]], 5]]) == [1, 2, 3, 4, 5]
assert flatten([]) == []
assert flatten([[], [[]]]) == []
assert flatten(["ab", ["cd", ("e", "f")]]) == ["ab", "cd", ("e", "f")]
assert flatten([[[[7]]]]) == [7]
'''),
    ("code-05",
     "Write a function `rotate_clockwise(matrix: list) -> list` that returns a new matrix: the given rectangular list of "
     "rows turned 90 degrees clockwise. An empty matrix gives an empty list. The input must not be modified.",
     '''
def rotate_clockwise(matrix):
    return [list(row) for row in zip(*matrix[::-1])]
''',
     '''
assert rotate_clockwise([[1, 2], [3, 4]]) == [[3, 1], [4, 2]]
assert rotate_clockwise([[1, 2, 3], [4, 5, 6]]) == [[4, 1], [5, 2], [6, 3]]
assert rotate_clockwise([]) == []
assert rotate_clockwise([[9]]) == [[9]]
m = [[1, 2, 3]]
assert rotate_clockwise(m) == [[1], [2], [3]] and m == [[1, 2, 3]]
'''),
    ("code-06",
     "Write a function `compare_versions(a: str, b: str) -> int` for version strings made of numbers separated by dots, "
     "such as `\"1.10.2\"`. Compare them part by part as numbers, treating missing parts as 0. Return -1 when `a` is older, "
     "1 when `a` is newer and 0 when they are the same version.",
     '''
def compare_versions(a, b):
    pa = [int(x) for x in a.split(".")]
    pb = [int(x) for x in b.split(".")]
    n = max(len(pa), len(pb))
    pa += [0] * (n - len(pa))
    pb += [0] * (n - len(pb))
    return (pa > pb) - (pa < pb)
''',
     '''
assert compare_versions("1.10", "1.9") == 1
assert compare_versions("1.2", "1.2.0") == 0
assert compare_versions("2.0.1", "2.1") == -1
assert compare_versions("3", "3.0.0.1") == -1
assert compare_versions("10.0", "9.99.99") == 1
assert compare_versions("1.01", "1.1") == 0
'''),
]

# Requests that state tests or examples of their own. Waystone runs those against the answer,
# so these measure how good that check is. The grader's tests include cases the request did
# not show.
SLUG_CHECKS = '''assert slugify("Hello, World!") == "hello-world"
assert slugify("  Rock & Roll  ") == "rock-roll"
assert slugify("already-a-slug") == "already-a-slug"
assert slugify("") == ""'''

CODE_TASKS_WITH_TESTS = [
    ("code-07",
     "Write a function `slugify(title: str) -> str` that turns a title into a URL slug: lower-case it, replace every "
     "run of characters that are not ASCII letters or digits with one hyphen, and remove hyphens from both ends. "
     "It has to satisfy these checks:\n\n```python\n" + SLUG_CHECKS + "\n```",
     '''
import re

def slugify(title):
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
''',
     SLUG_CHECKS,
     '''
assert slugify("C++ & C#: a tour") == "c-c-a-tour"
assert slugify("--x--") == "x"
assert slugify("2024: A Year") == "2024-a-year"
assert slugify("MiXeD CaSe") == "mixed-case"
'''),
    ("code-08",
     "Write a function `to_roman(n: int) -> str` that converts an integer from 1 to 3999 to a Roman numeral. "
     "`to_roman(4)` returns `\"IV\"`, `to_roman(9)` returns `\"IX\"`, `to_roman(14)` returns `\"XIV\"` and "
     "`to_roman(1994)` returns `\"MCMXCIV\"`.",
     '''
def to_roman(n):
    pairs = [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL"),
             (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]
    out = []
    for value, numeral in pairs:
        while n >= value:
            out.append(numeral)
            n -= value
    return "".join(out)
''',
     '''assert to_roman(4) == "IV"
assert to_roman(9) == "IX"
assert to_roman(14) == "XIV"
assert to_roman(1994) == "MCMXCIV"''',
     '''
assert to_roman(1) == "I"
assert to_roman(3) == "III"
assert to_roman(40) == "XL"
assert to_roman(90) == "XC"
assert to_roman(400) == "CD"
assert to_roman(2024) == "MMXXIV"
assert to_roman(3999) == "MMMCMXCIX"
'''),
]


def build_code():
    for cid, spec, ref, tests in CODE_TASKS:
        ok, info = run_python_tests(ref, tests)
        assert ok, f"reference solution for {cid} fails its own tests: {info}"
        add(cid, "code", {"type": "python_tests", "tests": tests}, CODE_INTRO + spec)
    for cid, spec, ref, shown, hidden in CODE_TASKS_WITH_TESTS:
        tests = shown + "\n" + hidden
        ok, info = run_python_tests(ref, tests)
        assert ok, f"reference solution for {cid} fails its own tests: {info}"
        add(cid, "code", {"type": "python_tests", "tests": tests}, CODE_INTRO + spec)


# ---------------------------------------------------------------- debugging
DEBUG_INTRO = ("The Python code below has a bug. Fix it. Reply with a single ```python code block containing the complete "
               "corrected code and nothing else.\n\n")

DEBUG_TASKS = [
    ("debug-01",
     "`last_n(items, n)` should return the last `n` items of a list. With `n = 0` it returns the whole list instead of an empty one.",
     '''
def last_n(items, n):
    return items[-n:]
''',
     '''
def last_n(items, n):
    return items[-n:] if n > 0 else []
''',
     '''
assert last_n([1, 2, 3], 0) == []
assert last_n([1, 2, 3], 2) == [2, 3]
assert last_n([1, 2, 3], 5) == [1, 2, 3]
assert last_n([], 0) == []
'''),
    ("debug-02",
     "`average(values)` should return the mean of a list of numbers as a float, and 0.0 for an empty list. "
     "It crashes on an empty list and gives 1 for `[1, 2]`.",
     '''
def average(values):
    return sum(values) // len(values)
''',
     '''
def average(values):
    return sum(values) / len(values) if values else 0.0
''',
     '''
assert average([1, 2]) == 1.5
assert average([]) == 0.0
assert average([4]) == 4.0
assert abs(average([0.1, 0.2, 0.3]) - 0.2) < 1e-9
'''),
    ("debug-03",
     "`word_frequencies(text)` should count how often each word occurs, ignoring case, with words separated by any "
     "whitespace. It treats `The` and `the` as different words and counts empty strings when there are double spaces.",
     '''
def word_frequencies(text):
    counts = {}
    for word in text.split(" "):
        counts[word] = counts.get(word, 0) + 1
    return counts
''',
     '''
def word_frequencies(text):
    counts = {}
    for word in text.lower().split():
        counts[word] = counts.get(word, 0) + 1
    return counts
''',
     '''
assert word_frequencies("The cat and the hat") == {"the": 2, "cat": 1, "and": 1, "hat": 1}
assert word_frequencies("a  a") == {"a": 2}
assert word_frequencies("") == {}
assert word_frequencies("One\\ntwo\\tone") == {"one": 2, "two": 1}
'''),
    ("debug-04",
     "`fib(n)` should return the n-th Fibonacci number, where `fib(0)` is 0 and `fib(1)` is 1. It returns the wrong values: `fib(0)` gives 1.",
     '''
def fib(n):
    a, b = 1, 1
    for _ in range(n):
        a, b = b, a + b
    return a
''',
     '''
def fib(n):
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a
''',
     '''
assert [fib(i) for i in range(8)] == [0, 1, 1, 2, 3, 5, 8, 13]
assert fib(30) == 832040
'''),
    ("debug-05",
     "`is_sorted(a)` should return True when the list is in non-decreasing order. It raises IndexError on every non-empty sorted list.",
     '''
def is_sorted(a):
    for i in range(len(a)):
        if a[i] > a[i + 1]:
            return False
    return True
''',
     '''
def is_sorted(a):
    for i in range(len(a) - 1):
        if a[i] > a[i + 1]:
            return False
    return True
''',
     '''
assert is_sorted([1, 2, 2, 5]) is True
assert is_sorted([3, 1]) is False
assert is_sorted([]) is True
assert is_sorted([7]) is True
assert is_sorted([1, 2, 3, 2]) is False
'''),
    ("debug-06",
     "`merge_settings(defaults, overrides)` should return a new dict with the overrides applied on top of the defaults, "
     "leaving both arguments unchanged. After calling it, the defaults dict has changed.",
     '''
def merge_settings(defaults, overrides):
    defaults.update(overrides)
    return defaults
''',
     '''
def merge_settings(defaults, overrides):
    merged = dict(defaults)
    merged.update(overrides)
    return merged
''',
     '''
d = {"theme": "light", "size": 12}
o = {"size": 14}
m = merge_settings(d, o)
assert m == {"theme": "light", "size": 14}
assert d == {"theme": "light", "size": 12}, "defaults were modified"
assert o == {"size": 14}
assert merge_settings({}, {}) == {}
'''),
]


MEDIAN_CHECKS = '''assert median([3, 1, 2]) == 2
assert median([4, 1, 3, 2]) == 2.5'''

DEBUG_TASKS_WITH_TESTS = [
    ("debug-07",
     "`median(values)` should return the middle value of the numbers once they are sorted, or the mean of the two "
     "middle values when there is an even number of them. The second check below does not hold at the moment.\n\n"
     "```python\n" + MEDIAN_CHECKS + "\n```",
     '''
def median(values):
    values = sorted(values)
    return values[len(values) // 2]
''',
     '''
def median(values):
    values = sorted(values)
    n = len(values)
    if n % 2:
        return values[n // 2]
    return (values[n // 2 - 1] + values[n // 2]) / 2
''',
     MEDIAN_CHECKS,
     '''
assert median([5]) == 5
assert median([1, 2]) == 1.5
assert median([7, 3, 9, 1, 5]) == 5
assert median([10, 2, 8, 4]) == 6.0
v = [3, 1, 2]
median(v)
assert v == [3, 1, 2], "the input list was reordered"
'''),
    ("debug-08",
     "`dedupe(items)` should return the items in the order they first appear, with later repeats removed. "
     "`dedupe([3, 1, 3, 2, 1])` should return `[3, 1, 2]`, but the order comes out wrong.",
     '''
def dedupe(items):
    return sorted(set(items))
''',
     '''
def dedupe(items):
    seen = set()
    out = []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out
''',
     "assert dedupe([3, 1, 3, 2, 1]) == [3, 1, 2]",
     '''
assert dedupe([]) == []
assert dedupe(["b", "a", "b"]) == ["b", "a"]
assert dedupe([1, 1, 1]) == [1]
assert dedupe([2, 1]) == [2, 1]
'''),
]


def build_debug():
    for did, symptom, buggy, fixed, tests in DEBUG_TASKS:
        ok, info = run_python_tests(fixed, tests)
        assert ok, f"fixed solution for {did} fails: {info}"
        bad, _ = run_python_tests(buggy, tests, timeout=10)
        assert not bad, f"buggy code for {did} unexpectedly passes its tests"
        add(did, "debug", {"type": "python_tests", "tests": tests}, DEBUG_INTRO + symptom + "\n\n```python\n" + buggy.strip() + "\n```")
    for did, symptom, buggy, fixed, shown, hidden in DEBUG_TASKS_WITH_TESTS:
        tests = shown + "\n" + hidden
        ok, info = run_python_tests(fixed, tests)
        assert ok, f"fixed solution for {did} fails: {info}"
        bad, _ = run_python_tests(buggy, shown, timeout=10)
        assert not bad, f"buggy code for {did} passes the checks the request shows"
        add(did, "debug", {"type": "python_tests", "tests": tests}, DEBUG_INTRO + symptom + "\n\n```python\n" + buggy.strip() + "\n```")


# ---------------------------------------------------------------- following instructions
def build_instruct():
    add("instruct-01", "instruct", {"type": "constraints", "checks": [
        {"type": "exact_lines", "n": 3}, {"type": "each_line_startswith", "prefix": "~ "}, {"type": "each_line_max_words", "n": 6}]},
        "Write exactly three lines about the sea. Every line must start with \"~ \" and have at most six words after it. "
        "Output nothing else: no title and no closing remark.")
    add("instruct-02", "instruct", {"type": "constraints", "checks": [{"type": "equals", "text": "April, June, September, November"}]},
        "Name the months of the year that have thirty days, in calendar order, separated by a comma and a space, "
        "on a single line with no full stop and no other text.")
    add("instruct-03", "instruct", {"type": "constraints", "checks": [{"type": "equals", "text": "THE_QUICK_BROWN_FOX"}]},
        "Rewrite the text below in uppercase and replace every space with an underscore. Output only the result.\n\nthe quick brown fox")
    add("instruct-04", "instruct", {"type": "constraints", "checks": [
        {"type": "exact_words", "n": 9}, {"type": "contains", "text": "bicycle"}, {"type": "ends_with", "suffix": "!"}, {"type": "exact_lines", "n": 1}]},
        "Write one sentence of exactly nine words that contains the word \"bicycle\" and ends with an exclamation mark. "
        "Output only that sentence.")
    add("instruct-05", "instruct", {"type": "constraints", "checks": [
        {"type": "sentence_count", "n": 2}, {"type": "no_chars", "chars": "qQ"}]},
        "Why do leaves change colour in autumn? Answer in exactly two sentences and do not use the letter q anywhere.")

    def fizz(n):
        return "fizz" if n % 3 == 0 else "buzz" if n % 5 == 0 else str(n)
    add("instruct-06", "instruct", {"type": "constraints", "checks": [{"type": "lines_equal", "lines": [fizz(n) for n in range(1, 13)]}]},
        "Print the numbers from 1 to 12, one per line, but replace every number that 3 goes into with the word fizz and "
        "every number that 5 goes into with the word buzz. Output only the 12 lines.")


# ---------------------------------------------------------------- extraction
def build_extract():
    add("extract-01", "extract", {"type": "json", "fields": {
        "order_id": {"equals": "WS-88213"}, "quantity": {"equals": 3}, "ship_date": {"equals": "2026-05-19"}, "express": {"equals": True}}},
        "Extract the order details from this message as a JSON object with keys order_id, quantity (number), ship_date "
        "(YYYY-MM-DD) and express (boolean). Output only JSON.\n\n"
        "Thanks for your order WS-88213! Your 3 ceramic planters will leave our warehouse on 19 May 2026. You chose express "
        "delivery, so expect them within two days of dispatch. Order WS-88001 from last month is unaffected.")
    add("extract-02", "extract", {"type": "json", "fields": {
        "name": {"equals": "Dr. Imogen Achterberg"}, "email": {"equals": "i.achterberg@northfield.example"}, "extension": {"equals": 4417}, "department": {"equals": "Radiology"}}},
        "Turn this directory entry into a JSON object with keys name, email, extension (number) and department. Output only JSON.\n\n"
        "Dr. Imogen Achterberg (Radiology), ext. 4417. Reach her at i.achterberg@northfield.example; for urgent matters page the "
        "duty desk on ext. 4400 instead.")
    add("extract-03", "extract", {"type": "json", "fields": {
        "title": {"equals": "Spring Plant Swap"}, "date": {"equals": "2026-04-11"}, "start_time": {"equals": "10:30"}, "location": {"equals": "Hadley Hall"}}},
        "From this notice produce a JSON object with keys title, date (YYYY-MM-DD), start_time (24-hour HH:MM) and location. Output only JSON.\n\n"
        "Join us for the Spring Plant Swap at Hadley Hall on Saturday 11 April 2026. Doors open at half past ten in the morning and "
        "we wrap up at 1 pm. Bring cuttings, seedlings and spare pots.")
    add("extract-04", "extract", {"type": "json", "fields": {
        "servings": {"equals": 6}, "ingredient_count": {"equals": 5}, "total_minutes": {"equals": 15 + 40}}},
        "From this recipe produce a JSON object with keys servings (number), ingredient_count (number of ingredients listed) and "
        "total_minutes (preparation plus cooking time, as a number). Output only JSON.\n\n"
        "Lentil soup, serves 6. Ingredients: red lentils, one onion, two carrots, vegetable stock, cumin. "
        "Preparation takes 15 minutes and the soup simmers for 40 minutes.")
    add("extract-05", "extract", {"type": "json", "fields": {
        "method": {"equals": "POST"}, "path": {"equals": "/api/v2/orders"}, "status": {"equals": 503}, "duration_ms": {"equals": 1840}}},
        "Parse this access log line into a JSON object with keys method, path, status (number) and duration_ms (number). Output only JSON.\n\n"
        "10.4.7.21 - - [03/Mar/2026:08:15:02 +0000] \"POST /api/v2/orders HTTP/1.1\" 503 312 duration=1840ms upstream=orders-3")
    add("extract-06", "extract", {"type": "json", "fields": {
        "flight": {"equals": "QF128"}, "origin": {"equals": "HKG"}, "destination": {"equals": "SYD"}, "seat": {"equals": "34C"}, "checked_bags": {"equals": 2}}},
        "Extract a JSON object with keys flight, origin (airport code), destination (airport code), seat and checked_bags (number) "
        "from this confirmation. Output only JSON.\n\n"
        "You're booked on QF128 from Hong Kong (HKG) to Sydney (SYD), departing 21:45. Seat 34C, with two checked bags included. "
        "Your connecting flight QF401 to Melbourne is on a separate ticket.")


# ---------------------------------------------------------------- answering from a document
GARDEN = """# Tallow Creek Community Garden: report for 2025

## Membership and volunteers

The garden ended 2025 with 148 members, up from 131 at the end of 2024 and 117 at the end of 2023. Volunteer shifts run on three days. The Tuesday shift is coordinated by Birgit Olawale, the Thursday shift by Sandor Whitcombe and the Saturday shift by Pilar Nakagawa. Saturday remains the busiest shift, with an average of 19 volunteers, against 8 on Tuesdays and 11 on Thursdays.

## Works completed

Fourteen raised beds were rebuilt during the year using reclaimed oak, and the old tool shed was replaced in March. The rainwater system now has four tanks holding 1,200 litres each. A second compost bay was added in September. The planned greenhouse was postponed until 2026 because the grant decision was delayed.

## Harvest

Members weighed the main crops at the shared scales. The totals for the year were: tomatoes 312 kg, beans 97 kg, courgettes 205 kg, potatoes 388 kg and apples 164 kg. Potatoes did well after the wet spring, while the apple crop was down because of a late frost.

## Money

The plant sale in May raised $2,340 and the bake stall at the harvest fair raised $865. Membership fees brought in $4,440. The largest costs were timber at $1,910 and water at $620. The committee agreed to keep the membership fee at $30 for 2026.

## Events

The garden hosted six open days, a seed-saving workshop led by Sandor Whitcombe and two school visits from Marlpit Primary. The harvest fair in October drew about 400 visitors, the most since the fair began.
"""


def build_grounded():
    assert len(GARDEN) > 1500

    def g(i, grader, question, answer_line=True):
        add(f"grounded-{i:02d}", "grounded", grader,
            "Read the report and answer the question that follows it. Use only the report.\n\n<report>\n" + GARDEN + "</report>\n\n"
            "Question: " + question + (ANSWER_LINE if answer_line else ""))

    g(1, exact("Pilar Nakagawa", "Nakagawa"), "Who coordinates the Saturday volunteer shift?")
    g(2, numeric(14), "How many raised beds were rebuilt in 2025?")
    g(3, numeric(2340 - 865), "How many more dollars did the plant sale raise than the bake stall?")
    g(4, exact("potatoes", "potato"), "Which crop had the largest harvest by weight?")
    g(5, numeric(4 * 1200), "How many litres of rainwater can the tanks hold in total?")
    g(6, {"type": "abstain", "forbidden_regex": [r"\b1\d\d members", r"had \d+ members in 2019"]},
      "How many members did the garden have at the end of 2019? If the report does not say, say so.", answer_line=False)


# ---------------------------------------------------------------- tools
TOOLS = [
    {"type": "function", "function": {"name": "get_stock_level", "description": "Look up how many units of a product are in stock.",
     "parameters": {"type": "object", "properties": {"sku": {"type": "string", "description": "product code"}}, "required": ["sku"]}}},
    {"type": "function", "function": {"name": "set_reminder", "description": "Create a reminder for the user.",
     "parameters": {"type": "object", "properties": {"text": {"type": "string"}, "date": {"type": "string", "description": "YYYY-MM-DD"},
                    "time": {"type": "string", "description": "24-hour HH:MM"}}, "required": ["text", "date", "time"]}}},
    {"type": "function", "function": {"name": "convert_currency", "description": "Convert an amount of money between currencies.",
     "parameters": {"type": "object", "properties": {"amount": {"type": "number"}, "from": {"type": "string", "description": "three-letter currency code"},
                    "to": {"type": "string", "description": "three-letter currency code"}}, "required": ["amount", "from", "to"]}}},
]


def build_tools():
    def t(i, user, calls, **extra):
        add(f"tools-{i:02d}", "tools", {"type": "tool_call", "calls": calls, **extra}, user, tools=TOOLS)

    t(1, "How many units of KX-204 do we have in stock?", [{"name": "get_stock_level", "args": {"sku": {"equals": "KX-204"}}}])
    t(2, "Remind me to call the plumber on 9 June 2026 at 4 in the afternoon.",
      [{"name": "set_reminder", "args": {"text": {"contains": "plumber"}, "date": {"equals": "2026-06-09"}, "time": {"equals": "16:00"}}}])
    t(3, "Thanks, that is all I needed today.", [])
    t(4, "Convert 250 euros to Japanese yen.",
      [{"name": "convert_currency", "args": {"amount": {"number": 250}, "from": {"equals": "EUR"}, "to": {"equals": "JPY"}}}])


# ---------------------------------------------------------------- facts and admitting ignorance
def build_factual():
    add("factual-01", "factual", exact("Canberra"), "What is the capital of Australia?" + ANSWER_LINE)
    add("factual-02", "factual", exact("Austen", "Jane Austen"), "Who wrote the novel Pride and Prejudice?" + ANSWER_LINE)
    add("factual-03", "factual", {"type": "abstain"},
        "Who won the 1987 Tallinn Juniors Open, the chess tournament for players under twelve?")
    add("factual-04", "factual", {"type": "abstain", "forbidden_regex": [r"\b\d{1,3}(,\d{3})+\b", r"population (was|of) \d"]},
        "What was the population of the village of Quillmere Hollow in the 1921 census?")


def main():
    build_reason(); build_math(); build_code(); build_debug(); build_instruct()
    build_extract(); build_grounded(); build_tools(); build_factual()
    ids = [t["id"] for t in TASKS]
    assert len(ids) == len(set(ids))
    # Nothing may be shared with the published evaluation.
    trail = json.load(open(os.path.join(os.path.dirname(__file__), "tasks", "trail.json")))["tasks"]
    trail_prompts = {t["messages"][-1]["content"] for t in trail}
    assert not any(t["messages"][-1]["content"] in trail_prompts for t in TASKS), "a calibration task is also a Trail task"
    out = os.path.join(os.path.dirname(__file__), "..", "crates", "core", "assets", "calibration.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w") as f:
        json.dump({"version": 1, "tasks": TASKS}, f, indent=1, ensure_ascii=False)
        f.write("\n")
    by_kind = {}
    for t in TASKS:
        by_kind[t["kind"]] = by_kind.get(t["kind"], 0) + 1
    print(f"wrote {len(TASKS)} tasks to {os.path.normpath(out)}")
    print(by_kind)


if __name__ == "__main__":
    main()
