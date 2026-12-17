#!/usr/bin/env python3
"""Flags comparative and superlative wording that is not backed by a published result.

    python3 eval/check_claims.py [files...]

By default it reads what users read as product copy: README.md, docs/BRAND.md, docs/INSTALL.md,
docs/WEB.md, the model cards in docs/models/, and the interface's text (ui/index.html and the
.tsx files under ui/src). The engineering documents (ARCHITECTURE, MEASUREMENTS, ROADMAP,
SECURITY, API) compare things with their own tables and tests beside them; pass them by name to
check them too.

A hit passes when, on its line or within three lines around it, there is either a reference to
an existing result (`results/<label>` or `eval/results/<label>`, where results/<label>.jsonl,
.meta.json or .json exists), or an HTML comment `<!-- claim-ok: reason -->`. Fenced code blocks
are skipped. Exits 1 when any hit is unsupported. See docs/BRAND.md, section 10.
"""
from __future__ import annotations

import glob
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
RESULTS = os.path.join(HERE, "results")

PATTERNS = [
    r"\bbeats?\b", r"\boutperform\w*", r"\bbetter than\b", r"\bas good as\b", r"\bon par with\b",
    r"\brivals?\b", r"\bequivalent to\b", r"\bcompetes? with\b",
    r"\bmatch(?:es|ing)? (?:claude|gpt|opus|gemini|chatgpt|frontier)",
    r"\bstate[- ]of[- ]the[- ]art\b", r"\bbest[- ]in[- ]class\b", r"\bworld[- ]class\b",
    r"\bfastest\b", r"\bsmartest\b",
    # "the most capable model that fits" picks among the installed models: not a claim.
    r"\bmost (?:capable|powerful|private|intelligent|advanced)\b(?! (?:installed |local )?(?:model|one)s?\b)",
    r"\brevolutionary\b", r"\bunlimited\b", r"\b100\s?% private\b", r"\bfree forever\b",
    r"\b(?:frontier|opus|gpt-?\d|claude)[- ]level\b",
]
WORDING = re.compile("|".join(PATTERNS), re.IGNORECASE)
EVIDENCE = re.compile(r"(?:eval/)?results/([A-Za-z0-9._-]+?)(?:\.jsonl|\.meta\.json|\.json)?(?=[`)\s,;:]|$)")
WAIVER = re.compile(r"<!--\s*claim-ok:\s*\S")


def result_exists(label: str) -> bool:
    label = label.rstrip(".")
    return any(os.path.exists(os.path.join(RESULTS, label + ext)) for ext in (".jsonl", ".meta.json", ".json", ""))


def check_file(path: str) -> list[str]:
    with open(path, encoding="utf-8") as f:
        lines = f.read().split("\n")
    problems = []
    fenced = False
    for i, line in enumerate(lines):
        if line.lstrip().startswith("```"):
            fenced = not fenced
            continue
        if fenced:
            continue
        for m in WORDING.finditer(line):
            window = "\n".join(lines[max(0, i - 3): i + 4])
            if WAIVER.search(window):
                continue
            refs = [r for r in EVIDENCE.findall(window)]
            if refs and all(result_exists(r) for r in refs):
                continue
            missing = [r for r in refs if not result_exists(r)]
            why = f"cites results that do not exist: {', '.join(missing)}" if missing else "no result cited nearby"
            problems.append(f"{os.path.relpath(path, ROOT)}:{i + 1}: \"{m.group(0)}\" ({why}): {line.strip()[:140]}")
    return problems


def default_files() -> list[str]:
    named = ["README.md", "docs/BRAND.md", "docs/INSTALL.md", "docs/WEB.md", "ui/index.html"]
    files = [os.path.join(ROOT, f) for f in named if os.path.exists(os.path.join(ROOT, f))]
    files += sorted(glob.glob(os.path.join(ROOT, "docs", "models", "*.md")))
    files += sorted(f for f in glob.glob(os.path.join(ROOT, "ui", "src", "**", "*.tsx"), recursive=True) if ".test." not in f)
    return files


def main(argv: list[str]) -> int:
    files = argv or default_files()
    problems = [p for f in files for p in check_file(f)]
    for p in problems:
        print(p)
    print(f"{len(files)} files checked, {len(problems)} unsupported claim(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
