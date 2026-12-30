#!/usr/bin/env python3
"""How many tokens does one weight sweep yield when the NPU's lanes verify a speculation tree?

The Lamina engine's lanes let one pass over the target model's weights serve several
activation vectors. Speculative decoding uses that: a small draft model proposes a tree of
likely continuations, the target model checks every node of the tree in one sweep, and
decoding advances by as many tokens as the target agrees with (plus the one it always gives).
The output is exactly what the target would have produced alone with greedy decoding.

This script measures the agreement instead of assuming it:

  1. the target model writes greedy continuations of a set of prompts;
  2. the draft model reads the same text, and for every token the target chose the rank the
     draft gave that token is recorded;
  3. from the ranks on half of the prompts a tree is built for each lane count (the nodes
     most likely to be accepted, the method of Sequoia: best-first over rank probabilities);
  4. on the other half, decoding with that tree is replayed token by token, and the tokens
     gained per sweep are counted. Then the halves are swapped.

A tree with L nodes uses L lanes: its root is the token already known but not yet evaluated.
The replay is exact for a fixed tree shape, because a node can only be accepted if every node
above it was, so only the draft's ranks along the true text matter.

What it does not measure: speed. The draft model has to run once per tree node that has
children, and attention over a tree costs more than over a chain; both are reported as counts
and left to the reader, because neither model has run on the phone's processor.

Needs llama-cpp-python and two GGUF models that share a tokenizer.
Usage: spec_tree.py --draft D.gguf --target T.gguf [--tokens 160] [--out result.json]
"""
from __future__ import annotations

import argparse
import hashlib
import heapq
import json
import time
from pathlib import Path

import numpy as np

PROMPTS = [
    "Explain how a refrigerator keeps food cold.",
    "Write a Python function that returns the n-th Fibonacci number, with a short explanation.",
    "Give me a packing list for a three-day hiking trip in autumn.",
    "Summarise the causes of the First World War in a paragraph.",
    "Write a short story about a lighthouse keeper who finds a message in a bottle.",
    "What is the difference between a virus and a bacterium?",
    "Describe step by step how to change a flat bicycle tyre.",
    "Write a polite email asking a landlord to repair a broken heater.",
    "Explain what a binary search is and when to use it.",
    "List five tips for sleeping better and say why each one helps.",
    "A train leaves at 9:40 and arrives at 13:05. How long is the journey? Show the working.",
    "Translate into French and then explain the grammar: 'I would have gone if I had known.'",
    "Compare electric cars and petrol cars for someone who drives 50 km a day.",
    "Write a C function that reverses a string in place and explain how it works.",
    "What should I consider before adopting a dog?",
    "Explain inflation to a twelve-year-old.",
]
LANES = [1, 2, 4, 8, 16, 32]
MAX_RANK = 8


def sha(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for blk in iter(lambda: f.read(1 << 22), b""):
            h.update(blk)
    return h.hexdigest()


NO_THINK = False   # --no-think: Qwen3-style models answer directly (an empty reasoning block)
ADD_BOS = True     # --no-bos: for tokenizers that add no beginning-of-sequence token (Qwen3)


def chat(prompt: str) -> str:
    s = f"<|im_start|>user\n{prompt}<|im_end|>\n<|im_start|>assistant\n"
    return s + "<think>\n\n</think>\n\n" if NO_THINK else s


def target_text(llm, prompt: str, n: int):
    toks = llm.tokenize(chat(prompt).encode(), add_bos=ADD_BOS, special=True)
    llm.reset()
    llm.eval(toks)
    out = []
    for _ in range(n):
        t = int(np.argmax(llm.scores[llm.n_tokens - 1]))
        if t == llm.token_eos():
            break
        out.append(t)
        llm.eval([t])
    return toks, out


def draft_ranks(llm, toks, out):
    llm.reset()
    llm.eval(toks + out)
    ranks = []
    for j, t in enumerate(out):
        row = np.asarray(llm.scores[len(toks) + j - 1])
        ranks.append(int((row > row[t]).sum()) + 1)
    return ranks


def build_tree(p, nodes: int):
    """Best-first: the `nodes` - 1 speculative nodes with the highest chance of being accepted.

    p[r-1] is the measured chance that the target's token has draft rank r. A node is the tuple
    of ranks on the way down from the root. Returns the set of nodes and how many have children.
    """
    tree, heap = set(), []
    if nodes > 1:
        heapq.heappush(heap, (-p[0], (1,)))
    while heap and len(tree) < nodes - 1:
        neg, path = heapq.heappop(heap)
        tree.add(path)
        if len(p) >= 1:
            heapq.heappush(heap, (neg * p[0], path + (1,)))                     # first child
        r = path[-1]
        if r < len(p) and p[r] > 0:
            heapq.heappush(heap, (neg / p[r - 1] * p[r], path[:-1] + (r + 1,)))  # next sibling
    parents = {q[:-1] for q in tree}
    return tree, len(parents), max((len(q) for q in tree), default=0)


def replay(tree, seqs):
    """Decode every sequence with the tree; returns (tokens, sweeps)."""
    tokens = sweeps = 0
    for ranks in seqs:
        i, n = 0, len(ranks)
        while i < n:
            sweeps += 1
            path, k = (), 0
            while i + k < n and path + (ranks[i + k],) in tree:   # the token the target wants is a node of the tree
                path += (ranks[i + k],)
                k += 1
            i += 1 + k                                            # the accepted nodes, and the one the last of them gives
        tokens += n
    return tokens, sweeps


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--draft", required=True)
    ap.add_argument("--target", required=True)
    ap.add_argument("--tokens", type=int, default=160)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--out")
    ap.add_argument("--no-think", action="store_true", help="append an empty <think></think> block (Qwen3 non-thinking mode)")
    ap.add_argument("--no-bos", action="store_true", help="do not add a beginning-of-sequence token")
    a = ap.parse_args()
    global NO_THINK, ADD_BOS
    NO_THINK, ADD_BOS = a.no_think, not a.no_bos
    from llama_cpp import Llama

    t0 = time.time()
    # logits_all: without it this runner does not keep the last token's scores where scores[n_tokens - 1] looks for them
    tgt = Llama(model_path=a.target, n_ctx=1024, n_threads=a.threads, logits_all=True, verbose=False)
    texts = [target_text(tgt, pr, a.tokens) for pr in PROMPTS]
    n_tok = sum(len(o) for _, o in texts)
    t_target = time.time() - t0
    vocab_t = tgt.n_vocab()
    samples = [tgt.detokenize(o[:24]).decode(errors="replace") for _, o in texts]
    for _, o in texts:                                               # a stuck decoder repeats one token; real text does not
        assert len(set(o)) > len(o) // 8, "the target's continuation is degenerate"
    del tgt
    drf = Llama(model_path=a.draft, n_ctx=1024, n_threads=a.threads, logits_all=True, verbose=False)
    assert drf.n_vocab() == vocab_t, "draft and target do not share a vocabulary"
    seqs = [draft_ranks(drf, toks, out) for toks, out in texts]
    del drf

    allr = np.array([r for s in seqs for r in s])
    hist = [float((allr == r).mean()) for r in range(1, MAX_RANK + 1)]
    res = {"draft": Path(a.draft).name, "draft_sha256": sha(a.draft), "target": Path(a.target).name, "target_sha256": sha(a.target),
           "prompts": len(PROMPTS), "target_tokens": int(n_tok), "tokens_per_prompt_limit": a.tokens,
           "continuations_start": samples, "decoding": "greedy; a node is accepted only if it is the target's own choice",
           "prompt_mode": "non-thinking (empty <think> block)" if NO_THINK else "plain chat template", "bos_token": ADD_BOS,
           "target_seconds": round(t_target, 1),
           "draft_rank_of_target_token": {str(r): round(h, 4) for r, h in zip(range(1, MAX_RANK + 1), hist)},
           "draft_rank_beyond_%d" % MAX_RANK: round(float((allr > MAX_RANK).mean()), 4), "lanes": {}}
    print(f"{res['target']} checked against {res['draft']}: {n_tok} tokens over {len(PROMPTS)} prompts "
          f"(target ran {t_target:.0f} s)")
    print("  draft's rank of the token the target chose: " + "  ".join(f"{r}: {h * 100:.1f}%" for r, h in zip(range(1, 5), hist)))
    halves = [(seqs[0::2], seqs[1::2]), (seqs[1::2], seqs[0::2])]
    for L in LANES:
        tok = swp = 0
        shape = None
        for fit, test in halves:
            fr = np.array([r for s in fit for r in s])
            p = [float((fr == r).mean()) for r in range(1, MAX_RANK + 1)]
            tree, parents, depth = build_tree(p, L)
            t, s = replay(tree, test)
            tok, swp = tok + t, swp + s
            shape = (parents, depth)
        chain = {tuple([1] * k) for k in range(1, L)}                # plain speculative decoding: one guess per position
        ct, cs = replay(chain, seqs)
        res["lanes"][str(L)] = {"tokens_per_sweep_tree": round(tok / swp, 3), "tokens_per_sweep_chain": round(ct / cs, 3),
                                "draft_runs_per_sweep_tree": shape[0], "tree_depth": shape[1]}
        print(f"  {L:2d} lanes: {tok / swp:5.2f} tokens per sweep with a tree (depth {shape[1]}, {shape[0]} draft runs per sweep); "
              f"{ct / cs:5.2f} with a single chain")
    if a.out:
        Path(a.out).write_text(json.dumps(res, indent=1) + "\n")


if __name__ == "__main__":
    main()
