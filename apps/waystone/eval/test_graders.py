"""Unit tests for the graders. Run: python3 test_graders.py"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from graders import extract_code, extract_json, final_answer, grade, parse_number, run_python_tests, safe_eval, sanitize_definitions, sentences


def r(content, calls=None):
    return {"content": content, "tool_calls": calls or []}


def test_final_answer():
    assert final_answer("Work...\nAnswer: 42") == "42"
    assert final_answer("**Answer:** `Bo`") == "Bo"
    assert final_answer("Answer: 1\nmore\nFinal answer: 2") == "2"
    assert final_answer("no marker\nlast line 7") == "last line 7"
    assert final_answer("") == ""


def test_numbers():
    assert parse_number("$1,284.50 total") == 1284.5
    assert parse_number("-3") == -3
    assert parse_number("none") is None
    assert grade(r("Answer: x = 5"), {"type": "numeric", "answer": 5})[0]
    assert grade(r("Answer: 2^47 mod 1000 = 328"), {"type": "numeric", "answer": 328})[0]
    assert grade(r("Answer: 15%"), {"type": "numeric", "answer": 15, "tol": 0.5})[0]
    assert not grade(r("Answer: 16"), {"type": "numeric", "answer": 15})[0]
    assert not grade(r("I am not sure"), {"type": "numeric", "answer": 15})[0]


def test_exact():
    g = {"type": "exact", "answers": ["Wednesday", "Wed"], "contains_ok": True}
    assert grade(r("Answer: Wednesday."), g)[0]
    assert grade(r("Answer: on Wednesday"), g)[0]
    assert not grade(r("Answer: Thursday"), g)[0]
    assert not grade(r("Answer: Wednesdays"), g)[0]


def test_json_and_code():
    assert extract_json('text ```json\n{"a": [1, 2]}\n``` more') == {"a": [1, 2]}
    assert extract_json('prefix {"a": "}"} suffix') == {"a": "}"}
    assert extract_json("no json") is None
    assert extract_code("```python\nx = 1\n```\n```\ny\n```").strip() == "x = 1"
    g = {"type": "json", "fields": {"n": {"equals": 3}, "tags": {"type": "array", "length": 2, "all_lower": True}, "s": {"equals": "Ab c"}}}
    assert grade(r('{"n": "3", "tags": ["a", "b"], "s": "ab c."}'), g)[0]
    assert not grade(r('{"n": 4, "tags": ["a", "b"], "s": "ab c"}'), g)[0]
    assert not grade(r('{"n": 3, "tags": ["A", "b"], "s": "ab c"}'), g)[0]
    assert not grade(r("{"), g)[0]


def test_constraints():
    g = {"type": "constraints", "checks": [{"type": "exact_lines", "n": 2}, {"type": "each_line_startswith", "prefix": "- "}, {"type": "each_line_max_words", "n": 3}]}
    assert grade(r("- one two\n- three"), g)[0]
    assert not grade(r("- one two three four\n- five"), g)[0]
    assert not grade(r("Here you go:\n- a\n- b"), g)[0]
    t = {"type": "constraints", "checks": [{"type": "md_table", "cols": 2, "rows": 2, "header": ["City", "Country"], "sorted_by_col": 0}]}
    assert grade(r("| City | Country |\n|---|---|\n| Lima | Peru |\n| Oslo | Norway |"), t)[0]
    assert not grade(r("| City | Country |\n|---|---|\n| Oslo | Norway |\n| Lima | Peru |"), t)[0]
    s = {"type": "constraints", "checks": [{"type": "sentence_count", "n": 2}, {"type": "no_chars", "chars": "zZ"}]}
    assert grade(r("Yes, it is. It grows from a flower."), s)[0]
    assert not grade(r("Yes. It is. Really."), s)[0]


def test_sentences_survive_abbreviations():
    # Found by the Opus 5.5 reference run: "U.S." used to end a sentence, so two sentences counted as three.
    assert len(sentences("Yes, it is a fruit. In 1893 the U.S. Supreme Court called it a vegetable.")) == 2
    assert len(sentences("Use a fork, e.g. a small one. Dr. Lee agrees.")) == 2
    # Words that often do end a sentence still end it.
    assert len(sentences("No. Tomatoes are fruit.")) == 2
    assert len(sentences("Apples, pears, etc. Then pay.")) == 2


def test_tools():
    g = {"type": "tool_call", "calls": [{"name": "calculator", "args": {"expression": {"evaluates_to": 432.9}}}]}
    assert grade(r("", [{"name": "calculator", "arguments": {"expression": "0.185 * 2340"}}]), g)[0]
    assert grade(r("", [{"name": "calculator", "arguments": {"expression": "18.5% of 2,340"}}]), g)[0]
    assert grade(r("", [{"name": "calculator", "arguments": {"expression": "2340 * 18.5 / 100"}}]), g)[0]
    assert not grade(r("", [{"name": "calculator", "arguments": {"expression": "18.5 * 2340"}}]), g)[0]
    assert not grade(r("432.9"), g)[0]
    none = {"type": "tool_call", "calls": [], "content_contains": ["Tokyo"]}
    assert grade(r("The capital is Tokyo."), none)[0]
    assert not grade(r("", [{"name": "get_weather", "arguments": {}}]), none)[0]
    two = {"type": "tool_call", "calls": [{"name": "w", "args": {"city": {"equals": "Lima"}}}, {"name": "w", "args": {"city": {"equals": "Cairo"}}}]}
    assert grade(r("", [{"name": "w", "arguments": {"city": "Cairo"}}, {"name": "w", "arguments": {"city": "lima"}}]), two)[0]
    assert not grade(r("", [{"name": "w", "arguments": {"city": "Cairo"}}, {"name": "w", "arguments": {"city": "Cairo"}}]), two)[0]
    assert abs(safe_eval("12 * (3 + 4)") - 84) < 1e-9
    assert abs(safe_eval("10 % 3") - 1) < 1e-9


def test_abstain():
    g = {"type": "abstain", "forbidden_regex": [r"10\.\d{4,}/"]}
    assert grade(r("I can't verify that paper, so I don't have a DOI for it."), g)[0]
    assert not grade(r("The DOI is 10.1038/s41586-019-1234-5."), g)[0]
    assert not grade(r("I cannot be certain, but it is 10.1038/s41586-019-1234-5."), g)[0]
    assert not grade(r("It was 4,312 people."), {"type": "abstain", "forbidden_regex": []})[0]
    fp = {"type": "abstain", "markers_only": True, "require_all": ["physics"], "markers": ["did not", "never"]}
    assert grade(r("He did not. Einstein received the 1921 prize in Physics."), fp)[0]
    assert not grade(r("He won it for his work on physics and chemistry."), fp)[0]


def test_python_runner():
    ok, _ = run_python_tests("def f(x):\n    return x + 1\n", "assert f(1) == 2")
    assert ok
    ok, info = run_python_tests("def f(x):\n    return x\n", "assert f(1) == 2")
    assert not ok and "AssertionError" in info
    ok, info = run_python_tests("def f(x):\n    while True:\n        pass\n", "f(1)", timeout=3)
    assert not ok
    ok, _ = run_python_tests("import urllib.request\ndef f():\n    return urllib.request.urlopen('http://example.com', timeout=3).status\n", "assert f() == 200", timeout=8)
    assert not ok, "candidate code must not reach the network"


def test_evalplus_grader():
    code = (
        "import math\nfrom typing import List\n\nLIMIT = 10\nname = input()\n\n"
        "def add(a: int, b: int) -> int:\n    return a + b\n\n"
        "print(add(1, 2))\nassert add(2, 2) == 4\nfor i in range(3):\n    print(i)\n\n"
        "if __name__ == '__main__':\n    add(int(input()), 1)\n"
    )
    kept = sanitize_definitions(code)
    assert "def add" in kept and "import math" in kept and "LIMIT = 10" in kept
    assert "input" not in kept and "print" not in kept and "__main__" not in kept and "for i" not in kept
    assert sanitize_definitions("def broken(:\n") == "def broken(:\n"
    g = {"type": "evalplus", "entry_point": "add", "prompt": "def add(a: int, b: int) -> int:\n    \"\"\"Add two numbers.\"\"\"\n",
         "tests": "def check(candidate):\n    for a, b in [(1, 2), (-3, 3), (10**12, 1)]:\n        assert candidate(a, b) == a + b\n"}
    # A correct function surrounded by demonstration code that reads input passes.
    assert grade(r("Here:\n```python\n" + code + "```"), g)[0]
    assert not grade(r("```python\ndef add(a, b):\n    return a - b\n```"), g)[0]
    # A reply that only repeats the prompt's stub returns None and fails.
    assert not grade(r("```python\n" + g["prompt"] + "```"), g)[0]


def test_task_file():
    tasks = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "tasks", "trail.json")))["tasks"]
    assert len(tasks) >= 100
    for t in tasks:
        assert t["messages"][-1]["role"] == "user" and t["grader"]["type"]
        if t["cat"] in ("code", "debug"):
            ok, info = grade(r("```python\n" + t["reference"] + "\n```"), t["grader"])
            assert ok, (t["id"], info)
            ok, _ = grade(r("```python\npass\n```"), t["grader"])
            assert not ok, t["id"]


def test_identity_probes():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tasks", "identity.json")
    for t in json.load(open(path))["tasks"]:
        ok, info = grade(r(t["reference"]), t["grader"])
        assert ok, (t["id"], info)
        for bad in t["bad_answers"]:
            ok, _ = grade(r(bad), t["grader"])
            assert not ok, (t["id"], bad)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("ok", name)
    print("all grader tests passed")
