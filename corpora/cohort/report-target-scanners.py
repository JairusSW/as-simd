#!/usr/bin/env python3
"""Check and summarize the archived target-only scanner qualification."""

import hashlib
import json
import math
import statistics
import sys
from pathlib import Path

root = Path(sys.argv[1])
manifest = json.loads((root / "manifest.json").read_text())
for name, expected in manifest["sha256"].items():
    assert hashlib.sha256((root / name).read_bytes()).hexdigest() == expected, name

SCANNERS = set(manifest["scanners"])
NAMES = set(manifest["names"])
assert len(SCANNERS) == 11 and len(NAMES) == 24 and SCANNERS <= NAMES


def rows(name):
    result = [json.loads(line) for line in (root / "receipts" / name).read_text().splitlines()]
    key = lambda row: row.get("kernel", row.get("name"))
    assert len(result) in (11, 24, 96, 120), (name, len(result))
    assert {key(row) for row in result} == (SCANNERS if len(result) == 11 else NAMES), name
    return result


def geomean(values):
    return math.exp(statistics.mean(map(math.log, values)))


def js_pair(prefix, old, new):
    forward = {row.get("name", row.get("kernel")): row for row in rows(prefix + "-forward.jsonl")}
    reverse = {row.get("name", row.get("kernel")): row for row in rows(prefix + "-reverse.jsonl")}
    assert set(forward) == set(reverse) == NAMES
    result = {}
    for name in NAMES:
        a, b = forward[name], reverse[name]
        assert a["moduleSha256"] == [old, new]
        assert b["moduleSha256"] == [new, old]
        assert len(a["samples"]) == len(b["samples"]) == 9
        assert all(len(pair) == 2 for pair in a["samples"] + b["samples"])
        result[name] = math.sqrt(a["median"] / b["median"])
    return result


def wago_pair(prefix, old_name, new_name, old, new):
    pairs = []
    for order in ("forward", "reverse"):
        entries = rows(prefix + "-" + order + ".jsonl")
        chosen = {(row["kernel"], row["name"]): row for row in entries if row["name"] in (old_name, new_name)}
        assert len(chosen) == 48
        pairs.append(chosen)
    result = {}
    for name in NAMES:
        times = []
        for chosen in pairs:
            a, b = chosen[name, old_name], chosen[name, new_name]
            assert (a["sha256"], b["sha256"]) == (old, new)
            assert len(a["samplesNS"]) == len(b["samplesNS"]) == 9
            assert a["medianNS"] == statistics.median(a["samplesNS"])
            assert b["medianNS"] == statistics.median(b["samplesNS"])
            times.append(a["medianNS"] / b["medianNS"])
        result[name] = geomean(times)
    return result


def shell_pair(prefix, old_file, new_file):
    pairs = []
    for order, expected in (("forward", (old_file, new_file)), ("reverse", (new_file, old_file))):
        entries = rows(prefix + "-" + order + ".jsonl")
        assert {row["kernel"] for row in entries} == SCANNERS
        assert all(tuple(Path(path).name for path in row["modules"]) == expected for row in entries)
        assert all(len(row["samples"]) == 9 and all(len(pair) == 2 for pair in row["samples"]) for row in entries)
        pairs.append({row["kernel"]: row for row in entries})
    result = {}
    for name in SCANNERS:
        a, b = pairs[0][name], pairs[1][name]
        forward = statistics.median(pair[0] / pair[1] for pair in a["samples"])
        reverse = statistics.median(pair[1] / pair[0] for pair in b["samples"])
        result[name] = math.sqrt(forward * reverse)
    return result


def show(label, result):
    other = f"other {geomean(result[n] for n in NAMES - SCANNERS):.3f}x  " if len(result) == 24 else ""
    print(f"{label:32} cohort {geomean(result.values()):.3f}x  scanners {geomean(result[n] for n in SCANNERS):.3f}x  {other}countEscapes {result['countEscapes']:.3f}x")


sha = manifest["sha256"]
old_arm, new_arm = sha["arm64-old.wasm"], sha["arm64-new.wasm"]
old_x64 = sha["x64-old.wasm"]
for engine in ("node", "bun"):
    for phase, size in ((0, 65536), (0, 1048576), (1, 1048576)):
        show(f"M4 {engine} {size} phase {phase}", js_pair(f"m4-{engine}-{phase}-{size}", old_arm, new_arm))
for phase in (0, 1):
    show(f"M4 Wago phase {phase}", wago_pair(f"m4-wago-{phase}", "wago", "arm64-scans", old_arm, new_arm))
show("Ryzen V8 x64 eight", js_pair("ryzen-node-0-1048576", old_x64, sha["x64-eight.wasm"]))
show("Ryzen V8 x64 simple", js_pair("ryzen-node-simple", old_x64, sha["x64-simple.wasm"]))
show("Ryzen JSC x64 eight", shell_pair("ryzen-jsc-eight", "x64-no-batch.wasm", "x64-scans.wasm"))
show("Ryzen JSC x64 simple", shell_pair("ryzen-jsc-simple", "x64-no-batch.wasm", "x64-simple.wasm"))
for phase in (0, 1):
    show(f"Ryzen Wago simple phase {phase}", wago_pair(f"ryzen-wago-{phase}", "wago", "x64-simple", old_x64, sha["x64-simple.wasm"]))
