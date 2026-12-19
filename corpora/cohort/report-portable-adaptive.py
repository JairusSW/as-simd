#!/usr/bin/env python3
"""Verify and summarize the large-buffer portable unary schedule screen."""

import hashlib
import json
import math
import statistics
import sys
from pathlib import Path

root = Path(sys.argv[1])
manifest = json.loads((root / "manifest.json").read_text())
for file, expected in manifest["sha256"].items():
    assert hashlib.sha256((root / file).read_bytes()).hexdigest() == expected, file
names = set(manifest["names"])
unary = set(manifest["unary"])
assert len(names) == 24 and len(unary) == 7 and unary <= names
input_hash = manifest["sha256"]["input.bin"]


def load(file):
    rows = [json.loads(line) for line in (root / "receipts" / file).read_text().splitlines()]
    assert len(rows) in (24, 96)
    return rows


def geometric(values):
    return math.exp(statistics.mean(map(math.log, values)))


def javascript(engine, phase):
    pairs = []
    for order, hashes in (("forward", [manifest["sha256"]["default.wasm"], manifest["sha256"]["adaptive.wasm"]]),
                          ("reverse", [manifest["sha256"]["adaptive.wasm"], manifest["sha256"]["default.wasm"]])):
        rows = load(f"{engine}-{phase}-{order}.jsonl")
        assert {row["name"] for row in rows} == names
        assert all(row["moduleSha256"] == hashes and row["inputSha256"] == input_hash and
                   row["length"] == 1048576 and row["bufferPhases"] == [phase, phase] and
                   len(row["samples"]) == 9 and all(len(pair) == 2 for pair in row["samples"])
                   for row in rows)
        pairs.append({row["name"]: row["median"] for row in rows})
    return {name: math.sqrt(pairs[0][name] / pairs[1][name]) for name in names}


def wago(phase):
    pairs = []
    for order in ("forward", "reverse"):
        rows = load(f"wago-{phase}-{order}.jsonl")
        assert {row["kernel"] for row in rows} == names
        assert all(row["inputSha256"] == input_hash and row["bufferPhase"] == phase and
                   row["size"] == 1048576 and row["wagoRevision"] == manifest["wagoRevision"]
                   for row in rows)
        selected = {(row["kernel"], row["name"]): row for row in rows if row["name"] in ("portable", "adaptive")}
        assert len(selected) == 48
        pairs.append(selected)
    result = {}
    for name in names:
        ratios = []
        for pair in pairs:
            old, new = pair[name, "portable"], pair[name, "adaptive"]
            assert old["sha256"] == manifest["sha256"]["default.wasm"]
            assert new["sha256"] == manifest["sha256"]["adaptive.wasm"]
            assert len(old["samplesNS"]) == len(new["samplesNS"]) == 9
            assert old["medianNS"] == statistics.median(old["samplesNS"])
            assert new["medianNS"] == statistics.median(new["samplesNS"])
            ratios.append(old["medianNS"] / new["medianNS"])
        result[name] = geometric(ratios)
    return result


for phase in (0, 1):
    for engine in ("node", "bun", "wago"):
        ratios = wago(phase) if engine == "wago" else javascript(engine, phase)
        print(f"{engine} phase {phase}: all {geometric(ratios.values()):.3f}x; unary {geometric(ratios[name] for name in unary):.3f}x; other {geometric(ratios[name] for name in names - unary):.3f}x")
        print("  " + " ".join(f"{name}={ratios[name]:.3f}x" for name in sorted(unary)))
