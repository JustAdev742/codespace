#!/usr/bin/env python3
"""Extract the HSS test vectors from the text of RFC 8554 (Appendix F).

Usage: rfc8554_vectors.py rfc8554.txt out.json
The RFC is fetched from https://www.rfc-editor.org/rfc/rfc8554.txt (not vendored).
"""
import json
import re
import sys

text = open(sys.argv[1], encoding="utf-8").read().splitlines()
start = next(i for i, l in enumerate(text) if l.startswith("Appendix F.  Test Cases"))
sections, cur = {}, None
for line in text[start:]:
    m = re.match(r"\s+Test Case (\d) (Public Key|Message|Signature|Private Key)\s*$", line)
    if m:
        cur = f"case{m.group(1)}_{m.group(2).lower().replace(' ', '_')}"
        sections[cur] = ""
        continue
    if cur is None or line.startswith(("McGrew", "RFC 8554")):
        continue
    if re.match(r"^(Acknowledgements|Authors' Addresses)", line):
        break
    body = re.split(r"[#|]", line)[0].split()
    if body and re.fullmatch(r"(?:[0-9a-f]{2})+", body[-1]):
        sections[cur] += body[-1]
out = [{"name": f"RFC 8554 Appendix F test case {n}", "public_key": sections[f"case{n}_public_key"],
        "message": sections[f"case{n}_message"], "signature": sections[f"case{n}_signature"]} for n in ("1", "2")]
json.dump(out, open(sys.argv[2], "w"), indent=1)
for v in out:
    print(v["name"], "pub", len(v["public_key"]) // 2, "msg", len(v["message"]) // 2, "sig", len(v["signature"]) // 2, "bytes")
