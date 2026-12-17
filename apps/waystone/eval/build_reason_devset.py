#!/usr/bin/env python3
"""Build eval/tasks/dev-reason.json: logic puzzles with answers proved by exhaustive search.

A development set for the reasoning checks, kept apart from Trail and from calibration: the
people, objects and sentence forms are generated here, and every puzzle is kept only if a
brute-force search over all possible worlds finds exactly one answer to its question. The
generator is seeded, so the file is reproducible:

    python3 eval/build_reason_devset.py            # writes eval/tasks/dev-reason.json
    python3 eval/build_reason_devset.py --check    # re-verifies the file without writing

Families: orderings (k-th tallest/oldest/fastest), seating in a row, scheduling over
weekdays, labelled boxes with a stated number of true labels, swap tracking, and truth-tellers
and liars. Each family has 6 puzzles.
"""
import itertools
import json
import random
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent / "tasks" / "dev-reason.json"
FORMAT = "\n\nFinish with one line of the form `Answer: <value>`."
NAMES = ["Priya", "Tomas", "Wren", "Dalia", "Emeka", "Lior", "Saskia", "Bruno", "Yuki", "Farid", "Greta", "Nnamdi",
         "Oksana", "Pablo", "Rhea", "Soren", "Talia", "Ugo", "Vesna", "Zane"]
ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"]
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]


def task(family, n, text, answers):
    return {"id": f"dev-reason-{family}-{n:02d}", "cat": "reason", "kind": "reason", "level": "dev",
            "messages": [{"role": "user", "content": text + FORMAT}],
            "grader": {"type": "exact", "answers": answers, "contains_ok": True}}


# ---------------------------------------------------------------- orderings
ORDER_SCALES = [
    ("height", "taller", "shorter", "tallest"),
    ("age", "older", "younger", "oldest"),
    ("speed", "faster", "slower", "fastest"),
]


def ordering(rng, n):
    scale, more, less, most = ORDER_SCALES[n % len(ORDER_SCALES)]
    people = rng.sample(NAMES, rng.choice([5, 6]))
    truth = people[:]  # truth[0] has the most of the quality
    rng.shuffle(truth)
    rank = {p: i for i, p in enumerate(truth)}
    k = rng.randrange(1, len(people) - 1)  # ask for a middle place: never trivially first or last
    # Candidate clues: pairwise comparisons, stated either way round.
    pairs = [(a, b) for a, b in itertools.combinations(people, 2)]
    rng.shuffle(pairs)
    clues = []
    for a, b in pairs:
        hi, lo = (a, b) if rank[a] < rank[b] else (b, a)
        clues.append((hi, lo))

    def answers(cs):
        found = set()
        for perm in itertools.permutations(people):
            r = {p: i for i, p in enumerate(perm)}
            if all(r[h] < r[l] for h, l in cs):
                found.add(perm[k])
                if len(found) > 1:
                    return found
        return found

    chosen = []
    for c in clues:
        chosen.append(c)
        if len(answers(chosen)) == 1:
            break
    # Drop clues the answer does not need.
    for c in chosen[:]:
        trial = [x for x in chosen if x != c]
        if len(answers(trial)) == 1:
            chosen = trial
    assert answers(chosen) == {truth[k]}
    sentences = []
    for h, l in chosen:
        sentences.append(f"{h} is {more} than {l}." if rng.random() < 0.5 else f"{l} is {less} than {h}.")
    rng.shuffle(sentences)
    names = ", ".join(people[:-1]) + " and " + people[-1]
    text = (f"{names} compare their {scale}s; no two are the same. " + " ".join(sentences)
            + f" Who is the {ORDINALS[k]} {most}?")
    return task("order", n, text, [truth[k]])


# ---------------------------------------------------------------- seating
def seating(rng, n):
    size = rng.choice([4, 5])
    people = rng.sample(NAMES, size)
    truth = people[:]
    rng.shuffle(truth)
    pos = {p: i for i, p in enumerate(truth)}

    def facts():
        out = []
        for a, b in itertools.permutations(people, 2):
            if abs(pos[a] - pos[b]) == 1 and a < b:
                out.append(("next", a, b))
            if pos[a] + 1 == pos[b]:
                out.append(("just_left", a, b))
            if pos[a] < pos[b] and pos[b] - pos[a] > 1:
                out.append(("left", a, b))
            if abs(pos[a] - pos[b]) > 1 and a < b:
                out.append(("not_next", a, b))
        for p in people:
            if 0 < pos[p] < size - 1:
                out.append(("not_end", p))
            for s in range(size):
                if pos[p] != s:
                    out.append(("not_seat", p, s))
        return out

    def holds(f, perm):
        r = {p: i for i, p in enumerate(perm)}
        if f[0] == "next":
            return abs(r[f[1]] - r[f[2]]) == 1
        if f[0] == "not_next":
            return abs(r[f[1]] - r[f[2]]) > 1
        if f[0] == "just_left":
            return r[f[1]] + 1 == r[f[2]]
        if f[0] == "left":
            return r[f[1]] + 1 < r[f[2]]
        if f[0] == "not_end":
            return 0 < r[f[1]] < size - 1
        if f[0] == "not_seat":
            return r[f[1]] != f[2]
        raise ValueError(f)

    target = rng.choice([0, size - 1, 1])

    def answers(fs):
        found = set()
        for perm in itertools.permutations(people):
            if all(holds(f, perm) for f in fs):
                found.add(perm[target])
                if len(found) > 1:
                    return found
        return found

    pool = facts()
    rng.shuffle(pool)
    chosen = []
    for f in pool:
        chosen.append(f)
        if len(answers(chosen)) == 1:
            break
    for f in chosen[:]:
        trial = [x for x in chosen if x != f]
        if len(answers(trial)) == 1:
            chosen = trial
    assert answers(chosen) == {truth[target]}

    def say(f):
        if f[0] == "next":
            return f"{f[1]} sits next to {f[2]}."
        if f[0] == "not_next":
            return f"{f[1]} does not sit next to {f[2]}."
        if f[0] == "just_left":
            return f"{f[1]} sits immediately to the left of {f[2]}."
        if f[0] == "left":
            return f"{f[1]} sits somewhere to the left of {f[2]}, but not next to them."
        if f[0] == "not_end":
            return f"{f[1]} is not at either end."
        if f[0] == "not_seat":
            return f"{f[1]} is not in seat {f[2] + 1}."
    sentences = [say(f) for f in chosen]
    rng.shuffle(sentences)
    where = {0: "the leftmost seat (seat 1)", size - 1: f"the rightmost seat (seat {size})", 1: "seat 2"}[target]
    names = ", ".join(people[:-1]) + " and " + people[-1]
    text = (f"{names} sit in a row of {size} seats, numbered 1 to {size} from left to right, one person per seat. "
            + " ".join(sentences) + f" Who sits in {where}?")
    return task("seat", n, text, [truth[target]])


# ---------------------------------------------------------------- scheduling
def scheduling(rng, n):
    size = rng.choice([4, 5])
    days = DAYS[:size]
    people = rng.sample(NAMES, size)
    truth = people[:]
    rng.shuffle(truth)
    day = {p: i for i, p in enumerate(truth)}
    pool = []
    for a, b in itertools.permutations(people, 2):
        if day[a] > day[b]:
            pool.append(("after", a, b))
        if day[a] + 1 == day[b]:
            pool.append(("day_before", a, b))
    for p in people:
        for d in range(size):
            if day[p] != d:
                pool.append(("not_on", p, d))
        if day[p] not in (0, size - 1):
            pool.append(("not_first_last", p))

    def holds(f, perm):
        r = {p: i for i, p in enumerate(perm)}
        if f[0] == "after":
            return r[f[1]] > r[f[2]]
        if f[0] == "day_before":
            return r[f[1]] + 1 == r[f[2]]
        if f[0] == "not_on":
            return r[f[1]] != f[2]
        if f[0] == "not_first_last":
            return 0 < r[f[1]] < size - 1

    who = rng.choice(people)

    def answers(fs):
        found = set()
        for perm in itertools.permutations(people):
            if all(holds(f, perm) for f in fs):
                found.add(perm.index(who))
                if len(found) > 1:
                    return found
        return found

    rng.shuffle(pool)
    chosen = []
    for f in pool:
        if f[0] in ("not_on", "not_first_last") and f[1] == who and rng.random() < 0.7:
            continue  # prefer clues that do not point straight at the person asked about
        chosen.append(f)
        if len(answers(chosen)) == 1:
            break
    if len(answers(chosen)) != 1:
        return None
    for f in chosen[:]:
        trial = [x for x in chosen if x != f]
        if len(answers(trial)) == 1:
            chosen = trial
    (d,) = answers(chosen)
    assert d == day[who]

    def say(f):
        if f[0] == "after":
            return f"{f[1]} speaks on a later day than {f[2]}."
        if f[0] == "day_before":
            return f"{f[1]} speaks the day before {f[2]}."
        if f[0] == "not_on":
            return f"{f[1]} does not speak on {days[f[2]]}."
        if f[0] == "not_first_last":
            return f"{f[1]} speaks neither first nor last."
    sentences = [say(f) for f in chosen]
    rng.shuffle(sentences)
    names = ", ".join(people[:-1]) + " and " + people[-1]
    text = (f"{names} each give one talk, on {', '.join(days[:-1])} and {days[-1]}, one talk per day. "
            + " ".join(sentences) + f" On which day does {who} speak?")
    return task("schedule", n, text, [days[day[who]]])


# ---------------------------------------------------------------- labelled boxes
def boxes(rng, n):
    count = rng.choice([3, 4])
    labels_of = "ABCD"[:count]
    obj = rng.choice(["key", "ring", "coin", "ticket"])

    def statements(box):
        out = [("here", box), ("not_here", box)]
        for other in labels_of:
            if other != box:
                out += [("in", other), ("not_in", other)]
        return out

    def true_in(st, box_of_label, where):
        kind, b = st
        if kind == "here":
            return where == box_of_label
        if kind == "not_here":
            return where != box_of_label
        if kind == "in":
            return where == b
        if kind == "not_in":
            return where != b

    for _ in range(500):
        chosen = {b: rng.choice(statements(b)) for b in labels_of}
        true_count = rng.choice([1, count - 1]) if count == 4 else rng.choice([1, 2])
        worlds = [w for w in labels_of if sum(true_in(chosen[b], b, w) for b in labels_of) == true_count]
        if len(worlds) == 1:
            break
    else:
        return None

    def say(b, st):
        kind, x = st
        return {"here": f"The {obj} is in this box", "not_here": f"The {obj} is not in this box",
                "in": f"The {obj} is in box {x}", "not_in": f"The {obj} is not in box {x}"}[kind]
    names = ", ".join(labels_of[:-1]) + " and " + labels_of[-1]
    lines = " ".join(f"The label on box {b} reads \"{say(b, chosen[b])}\"." for b in labels_of)
    how_many = {1: "Exactly one", 2: "Exactly two", 3: "Exactly three"}[true_count]
    text = (f"A {obj} is hidden in exactly one of {count} boxes, {names}. {lines} {how_many} of the {count} labels "
            f"{'is' if true_count == 1 else 'are'} true. Which box holds the {obj}?")
    return task("boxes", n, text, [worlds[0], f"box {worlds[0]}"])


# ---------------------------------------------------------------- swaps
def swaps(rng, n):
    things = rng.choice([("cups", ["left", "middle", "right"]), ("cards", ["first", "second", "third", "fourth"])])
    kind, places = things
    item = "pea" if kind == "cups" else "ace"
    start = rng.randrange(len(places))
    at = start
    steps = []
    for _ in range(rng.choice([4, 5, 6])):
        a, b = rng.sample(range(len(places)), 2)
        steps.append((a, b))
        if at == a:
            at = b
        elif at == b:
            at = a
    order = ["First", "Then", "After that", "Next", "Then", "Last"]
    said = []
    for i, (a, b) in enumerate(steps):
        word = order[i] if i < len(steps) - 1 else "Last"
        noun = "cups" if kind == "cups" else "cards"
        said.append(f"{word}, the {places[a]} and {places[b]} {noun} swap places.")
    where = ", ".join(places[:-1]) + " or " + places[-1]
    if kind == "cups":
        text = (f"A {item} is under the {places[start]} of three cups standing in a row: left, middle and right. "
                + " ".join(said) + f" Where is the {item} now: {where}?")
    else:
        text = (f"Four cards lie face down in a row, in positions first to fourth from the left; the {item} is in the "
                f"{places[start]} position. " + " ".join(said)
                + f" In which position is the {item} now: {where}?")
    return task("swap", n, text, [places[at]])


# ---------------------------------------------------------------- truth-tellers and liars
def liars(rng, n):
    people = rng.sample(NAMES, 3)

    def statements(speaker):
        others = [p for p in people if p != speaker]
        out = []
        for o in others:
            out += [("is_liar", o), ("is_truthful", o)]
        a, b = others
        out += [("same", a, b), ("differ", a, b), ("at_least_one_liar", None), ("exactly_one_truthful", None),
                ("self_and_other_liar", others[0])]
        return out

    def value(st, world, speaker):
        kind, x = st[0], st[1]
        if kind == "is_liar":
            return not world[x]
        if kind == "is_truthful":
            return world[x]
        if kind == "same":
            return world[x] == world[st[2]]
        if kind == "differ":
            return world[x] != world[st[2]]
        if kind == "at_least_one_liar":
            return not all(world.values())
        if kind == "exactly_one_truthful":
            return sum(world.values()) == 1
        if kind == "self_and_other_liar":
            return (not world[speaker]) and (not world[x])

    for _ in range(2000):
        speakers = rng.sample(people, rng.choice([2, 3]))
        said = {s: rng.choice(statements(s)) for s in speakers}
        worlds = []
        for bits in itertools.product([True, False], repeat=3):
            world = dict(zip(people, bits))
            if all(value(said[s], world, s) == world[s] for s in speakers):
                worlds.append(world)
        if len(worlds) == 1:
            break
    else:
        return None
    world = worlds[0]

    def say(s, st):
        kind, x = st[0], st[1]
        return {"is_liar": f"{x} is a liar.", "is_truthful": f"{x} always tells the truth.",
                "same": f"{x} and {st[2] if len(st) > 2 else ''} are the same kind.",
                "differ": f"{x} and {st[2] if len(st) > 2 else ''} are different kinds.",
                "at_least_one_liar": "At least one of us three is a liar.",
                "exactly_one_truthful": "Exactly one of us three tells the truth.",
                "self_and_other_liar": f"Both {x} and I are liars."}[kind]
    lines = " ".join(f"{s} says: \"{say(s, said[s])}\"" for s in speakers)
    truthful = [p for p in people if world[p]]
    if rng.random() < 0.5 or not truthful:
        ask, answer = "How many of the three tell the truth? Answer with a number.", [str(len(truthful))]
    else:
        q = rng.choice(people)
        ask, answer = f"Is {q} a truth-teller or a liar?", ["truth-teller" if world[q] else "liar"]
    names = ", ".join(people[:-1]) + " and " + people[-1]
    text = (f"On an island, every person either always tells the truth or always lies. You meet {names}. {lines} "
            + ask)
    return task("liars", n, text, answer)


FAMILIES = [("order", ordering), ("seat", seating), ("schedule", scheduling), ("boxes", boxes), ("swap", swaps),
            ("liars", liars)]


def build():
    rng = random.Random(20261217)
    tasks = []
    for name, make in FAMILIES:
        made = 0
        tries = 0
        while made < 6:
            tries += 1
            assert tries < 200, name
            t = make(rng, made + 1)
            if t is not None:
                tasks.append(t)
                made += 1
    return tasks


if __name__ == "__main__":
    tasks = build()
    if "--check" in sys.argv:
        saved = json.loads(OUT.read_text())
        assert saved["tasks"] == tasks, "the file differs from what the generator makes"
        print(f"ok: {len(tasks)} puzzles match the generator")
        sys.exit(0)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"name": "dev-reason", "note": __doc__.strip().splitlines()[0], "tasks": tasks}, indent=1) + "\n")
    print(f"wrote {len(tasks)} puzzles to {OUT}")
