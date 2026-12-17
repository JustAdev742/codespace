#!/usr/bin/env python3
"""Check the device tree against the Linux 6.17 binding schemas, the way the kernel's
dt_binding_check and dtbs_check do, with the bindings this SoC adds.

Steps:
  1. Fetch the Linux 6.17 source tarball through verification/fetch.py (once, into build/fetch/,
     checked against kernel.org's SHA-256; make driver-deps uses the same file) and take only
     Documentation/devicetree/bindings from it.
  2. Apply bindings/linux-6.17.patch (the vendor prefixes and the SoC-specific compatibles that
     existing bindings need) and add the project's own bindings (bindings/ and the driver's).
  3. Check every added or changed binding against dtschema's meta-schemas (dt-doc-validate),
     then build the processed schema and check each binding's example against it.
  4. Compile strata-one.dts and check it (dt-validate -m): every error, and every node whose
     compatible no schema matches.
  5. Plant faults in copies of the device tree and check that each one is caught.

Writes verification/results/dt_schema.json. Needs dtschema (requirements.txt), dtc, curl, patch.
"""
import ast
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
WORK = ROOT / "build" / "dtcheck"
KERNEL = "6.17"
TARBALL = ROOT / "build" / "fetch" / "linux-6.17.tar.xz"                      # verification/fetch.py linux-src
SHA256 = "9b607166a1c999d8326098121222feb080a20a3253975fcdfa2de96ba7f757a7"   # kernel.org sha256sums.asc
BIN = Path(sys.executable).parent                                             # dtschema's tools sit beside python
OURS = sorted(p for p in (HERE / "bindings").rglob("*.yaml"))
DRIVER_BINDING = ROOT / "drivers" / "linux" / "strata,weight-path-proto.yaml"
# Nodes for blocks whose supplier is not chosen: no binding can be written until it is.
# The core-rail regulators: power/pdn/tps6287x_design.py decides part, bus and address; the board wires bus A to
# PMA_SCL/SDA and bus B to PMB_SCL/SDA (motherboard/gen/design.py), which are these two controllers.
REGULATOR_DESIGN = ROOT / "power" / "results" / "tps6287x_design.json"
PM_BUS = {"A": "i2c@10025000", "B": "i2c@10026000"}
PLACEHOLDERS = {"strata,s1-gpu-placeholder", "strata,s1-display-placeholder", "strata,s1-isp-placeholder",
                "strata,s1-vcodec-placeholder"}


def run(cmd, **kw):
    return subprocess.run([str(c) for c in cmd], capture_output=True, text=True, **kw)


def tool(name):
    return BIN / name if (BIN / name).exists() else name


def fetch():
    if not TARBALL.exists():
        r = subprocess.run([sys.executable, str(ROOT / "verification" / "fetch.py"), "linux-src"])
        if r.returncode:
            sys.exit("could not fetch the Linux 6.17 source; run: python3 verification/fetch.py linux-src")
    digest = hashlib.sha256(TARBALL.read_bytes()).hexdigest()
    if digest != SHA256:
        sys.exit(f"{TARBALL} has SHA-256 {digest}, expected {SHA256}")
    pristine = WORK / "pristine"
    if not (pristine / "Documentation/devicetree/bindings/vendor-prefixes.yaml").exists():
        shutil.rmtree(pristine, ignore_errors=True)
        prefix = f"linux-{KERNEL}/Documentation/devicetree/bindings/"
        with tarfile.open(TARBALL) as tf:
            members = []
            for m in tf:
                if m.name.startswith(prefix):
                    m.name = m.name[len(f"linux-{KERNEL}/"):]
                    members.append(m)
            tf.extractall(pristine, members=members, filter="data")
    return digest


def prepare():
    tree = WORK / "tree"
    shutil.rmtree(tree, ignore_errors=True)
    shutil.copytree(WORK / "pristine", tree)
    r = run(["patch", "-p1", "--forward", "--batch", "-d", tree, "-i", HERE / "bindings" / "linux-6.17.patch"])
    if r.returncode:
        sys.exit("bindings/linux-6.17.patch does not apply:\n" + r.stdout + r.stderr)
    changed = sorted(set(re.findall(r"^\+\+\+ b/(\S+)", (HERE / "bindings" / "linux-6.17.patch").read_text(), re.M)))
    bindings = tree / "Documentation/devicetree/bindings"
    added = []
    for src in OURS + [DRIVER_BINDING]:
        rel = src.relative_to(HERE / "bindings") if src != DRIVER_BINDING else Path("misc") / src.name
        dst = bindings / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(src, dst)
        added.append(dst)
    return bindings, [tree / c for c in changed], added


def lines_of(text, dtb):
    """dt-validate prints one message per line, with 'from schema' lines indented below it."""
    out = []
    for ln in text.splitlines():                         # it prints the path relative to the working directory
        m = re.match(r"\S*" + re.escape(dtb.name) + r": (.*)$", ln)
        if m:
            out.append(m.group(1))
    return out


def validate(dtb, schema):
    r = run([tool("dt-validate"), "-m", "-s", schema, dtb])
    msgs = lines_of(r.stdout + r.stderr, dtb)
    unmatched, errors = [], []
    for m in msgs:
        u = re.match(r"(\S+): failed to match any schema with compatible: (.*)", m)
        if u:
            unmatched.append({"node": u.group(1), "compatible": ast.literal_eval(u.group(2))})
        else:
            errors.append(m)
    return unmatched, errors, r.returncode


def dtc(src, dst, include=None):
    cmd = ["dtc", "-q", "-I", "dts", "-O", "dtb", "-o", dst]
    if include:
        cmd += ["-i", include]
    r = run(cmd + [src])
    return r.returncode, (r.stdout + r.stderr).strip()


def children(listing, node):
    """{child node name: {property: text of its value}} for the first node of this name in dtc's listing."""
    start = listing.index(node + " {")
    depth, out, cur = 0, {}, None
    for ln in listing[start:].splitlines():
        t = ln.strip()
        if t.endswith("{"):
            depth += 1
            if depth == 2:
                cur = out.setdefault(t[:-1].strip().split(":")[-1].strip(), {})
        elif t.startswith("}"):
            depth -= 1
            if depth == 1:
                cur = None
            if depth == 0:
                break
        elif depth == 2 and cur is not None and t.endswith(";"):
            k, _, v = t[:-1].partition("=")
            cur[k.strip()] = v.strip()
    return out


def regulators_against_design(listing):
    """Every difference between the regulator nodes of the device tree and the regulator design's result."""
    design = json.loads(REGULATOR_DESIGN.read_text())
    diffs = []
    for bus, node in PM_BUS.items():
        have = {k: v for k, v in children(listing, node).items() if k.startswith("regulator@")}
        want = {f"regulator@{int(addr, 16):x}": rail for addr, rail in design["i2c"][bus].items()}
        for name in sorted(set(have) | set(want)):
            if name not in have or name not in want:
                diffs.append(f"{node}/{name}: " + ("not in the device tree" if name in want else "not in the regulator design"))
                continue
            r, props = design["rails"][want[name]], have[name]
            part = r["part"].lower().removesuffix("z0")
            if props.get("compatible") != f'"ti,{part}"':
                diffs.append(f"{node}/{name}: compatible {props.get('compatible')}, design has {part}")
            if props.get("regulator-name") != f'"{want[name]}"':
                diffs.append(f"{node}/{name}: named {props.get('regulator-name')}, design has {want[name]}")
            lo, hi = (int(props.get(k, "<0>").strip("<>"), 16) for k in ("regulator-min-microvolt", "regulator-max-microvolt"))
            if not lo <= round(r["startup_v"] * 1e6) <= hi:
                diffs.append(f"{node}/{name}: start-up voltage {r['startup_v']} V of its strap is outside {lo}-{hi} uV")
    return diffs


def main():
    digest = fetch()
    bindings, changed, added = prepare()
    res = {"linux": KERNEL, "tarball_sha256": digest,
           "dtschema": run([tool("dt-validate"), "-V"]).stdout.strip(),
           "dtc": run(["dtc", "--version"]).stdout.strip()}

    # 3. the bindings themselves, then their examples
    docs = run([tool("dt-doc-validate"), "-u", bindings] + changed + added)
    res["bindings_checked_against_meta_schema"] = [str(p.relative_to(bindings.parents[2])) for p in changed + added]
    res["meta_schema_errors"] = [ln for ln in (docs.stdout + docs.stderr).splitlines() if ln.strip()]
    schema = WORK / "processed-schema.json"
    r = run([tool("dt-mk-schema"), "-j", bindings])
    if r.returncode:
        sys.exit("dt-mk-schema failed:\n" + r.stderr)
    schema.write_text(r.stdout)
    examples = []
    for b in added:
        ex = WORK / "examples" / (b.stem + ".dts")
        ex.parent.mkdir(parents=True, exist_ok=True)
        e = run([tool("dt-extract-example"), b])
        if not e.stdout.strip():
            continue
        ex.write_text(e.stdout)
        code, msg = dtc(ex, ex.with_suffix(".dtb"))
        unmatched, errors, _ = validate(ex.with_suffix(".dtb"), schema) if code == 0 else ([], [msg], 1)
        examples.append({"binding": b.name, "compiles": code == 0, "errors": errors,
                         "unmatched": [u["compatible"] for u in unmatched]})
    res["examples"] = examples

    # 4. the board's device tree
    dtb = WORK / "strata-one.dtb"
    code, msg = dtc(HERE / "strata-one.dts", dtb, HERE)
    if code:
        sys.exit("dtc failed:\n" + msg)
    unmatched, errors, _ = validate(dtb, schema)
    listing = run(["dtc", "-q", "-I", "dtb", "-O", "dts", dtb]).stdout
    res["board"] = {"source": "operating-system/strata-one.dts", "dtc_warnings": msg,
                    "nodes_with_a_compatible": listing.count("compatible = "),
                    "errors": errors, "unmatched_compatibles": unmatched}
    unexpected = [u for u in unmatched if not set(u["compatible"]) & PLACEHOLDERS]
    reg_diffs = regulators_against_design(listing)
    res["board"]["regulators_against_the_design"] = {"design": str(REGULATOR_DESIGN.relative_to(ROOT)), "differences": reg_diffs}

    # 5. planted faults: each must produce at least one error the unchanged tree does not have
    src = (HERE / "strata-s1.dtsi").read_text()
    faults = {
        "carousel without interrupt-names": ('interrupt-names = "done", "scrub";\n', ""),
        "an extension Linux 6.17 does not define": ('"zba", "zbb", "zbs"', '"b"'),
        "APLIC without its SoC-specific compatible": ('compatible = "strata,s1-aplic", "riscv,aplic";', 'compatible = "riscv,aplic";'),
        "an undocumented property on the engine": ("strata,stream = <&carousel>;", "strata,stream = <&carousel>;\n\t\t\tstrata,rows = <8>;"),
        "mailbox with two cells": ("#mbox-cells = <1>;", "#mbox-cells = <2>;"),
        "engine without its streamer": ("\t\t\tstrata,stream = <&carousel>;\n", ""),
    }
    board_src = (HERE / "strata-one.dts").read_text()
    board_faults = {     # in the board file; the last two pass the schema and must be caught by the comparison with the design
        "a regulator mode the binding does not define": ("regulator-boot-on;\n\t\tregulator-always-on;", "regulator-initial-mode = <3>;"),
        "a regulator at an address its strap does not give": ("vdd_lit: regulator@43 {", "vdd_lit: regulator@44 {"),
        "a regulator of another current rating": ('compatible = "ti,tps62871";', 'compatible = "ti,tps62873";'),
    }
    caught = {}
    for name, (old, new) in board_faults.items():
        d = WORK / "faults" / re.sub(r"\W+", "-", name)
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir(parents=True)
        assert old in board_src, name
        text = board_src.replace(old, new, 1)
        if "regulator@44" in text:
            text = text.replace("reg = <0x43>;", "reg = <0x44>;", 1)
        (d / "strata-one.dts").write_text(text)
        shutil.copy(HERE / "strata-s1.dtsi", d / "strata-s1.dtsi")
        code, msg = dtc(d / "strata-one.dts", d / "f.dtb", d)
        _, errs, _ = validate(d / "f.dtb", schema) if code == 0 else ([], [msg], 1)
        diffs = regulators_against_design(run(["dtc", "-q", "-I", "dtb", "-O", "dts", d / "f.dtb"]).stdout) if code == 0 else []
        caught[name] = len([e for e in errs if e not in errors]) + len(diffs)
    for name, (old, new) in faults.items():
        d = WORK / "faults" / re.sub(r"\W+", "-", name)
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir(parents=True)
        assert old in src, name
        (d / "strata-s1.dtsi").write_text(src.replace(old, new, 1))
        shutil.copy(HERE / "strata-one.dts", d / "strata-one.dts")
        code, msg = dtc(d / "strata-one.dts", d / "f.dtb", d)
        _, errs, _ = validate(d / "f.dtb", schema) if code == 0 else ([], [msg], 1)
        caught[name] = len([e for e in errs if e not in errors])
    res["planted_faults"] = caught

    ok = (not res["meta_schema_errors"] and all(e["compiles"] and not e["errors"] and not e["unmatched"] for e in examples)
          and not errors and not unexpected and not reg_diffs and all(caught.values()))
    res["passed"] = ok
    out = ROOT / "verification" / "results" / "dt_schema.json"
    out.write_text(json.dumps(res, indent=1) + "\n")
    print(f"bindings: {len(changed)} changed, {len(added)} added, {len(res['meta_schema_errors'])} meta-schema errors; "
          f"examples: {sum(1 for e in examples if not e['errors'] and not e['unmatched'])} of {len(examples)} pass; "
          f"board: {res['board']['nodes_with_a_compatible']} nodes with a compatible, {len(errors)} errors, "
          f"{len(unmatched)} without a binding ({len(unmatched) - len(unexpected)} of them placeholders); "
          f"planted faults caught: {sum(1 for v in caught.values() if v)} of {len(caught)}")
    print(f"regulators against {REGULATOR_DESIGN.relative_to(ROOT)}: {len(reg_diffs)} differences")
    for m in res["meta_schema_errors"] + errors + [str(u) for u in unexpected] + reg_diffs:
        print("  ", m[:300])
    for e in examples:
        for m in e["errors"]:
            print("   example", e["binding"], m[:300])
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
