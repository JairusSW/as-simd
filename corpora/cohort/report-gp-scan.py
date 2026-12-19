#!/usr/bin/env python3
"""Verify the archived four-mask GP popcount experiment."""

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
scanners = set(manifest["scanners"])
assert len(names) == 24 and len(scanners) == 11 and scanners < names
sha = manifest["sha256"]


def rows(file):
    return [json.loads(line) for line in (root / file).read_text().splitlines()]


def geomean(values):
    return math.exp(statistics.mean(map(math.log, values)))


for runtime in ("node", "bun"):
    paired = {}
    for order in ("forward", "reverse"):
        found = rows(runtime + "-" + order + ".jsonl")
        assert len(found) == 24 and {row["name"] for row in found} == names
        for row in found:
            assert row["arch"] == "arm64" and row["length"] == manifest["length"]
            assert row["callsPerRound"] == 32 and row["inputSha256"] == sha["input.bin"]
            assert row["moduleSha256"] == ([sha["default.wasm"], sha["gp4.wasm"]]
                                           if order == "forward" else [sha["gp4.wasm"], sha["default.wasm"]])
            assert len(row["samples"]) == 9 and all(len(pair) == 2 for pair in row["samples"])
            assert math.isclose(row["median"], statistics.median(a / b for a, b in row["samples"]))
        paired[order] = {row["name"]: row for row in found}
    ratios = {name: math.sqrt(paired["forward"][name]["median"] /
                              paired["reverse"][name]["median"]) for name in names}
    print(json.dumps({"runtime": runtime, "all24": round(geomean(ratios.values()), 3),
                      "scanners": round(geomean(ratios[name] for name in scanners), 3),
                      "belowParity": sum(ratios[name] < 1 for name in scanners)}, sort_keys=True))

paired = {}
profiles = {"plain", "hand", "wago", "control", "gp4"}
for order in ("forward", "reverse"):
    found = rows("wago-" + order + ".jsonl")
    assert len(found) == 24 * len(profiles)
    assert {(row["kernel"], row["name"]) for row in found} == {
        (name, profile) for name in names for profile in profiles}
    for row in found:
        assert row["arch"] == "arm64" and row["size"] == manifest["length"]
        assert row["calls"] == 32 and row["order"] == order
        assert row["inputSha256"] == sha["input.bin"] and row["wagoRevision"] == manifest["wagoRevision"]
        module = "default" if row["name"] == "wago" else row["name"]
        assert row["sha256"] == sha[module + ".wasm"]
        assert len(row["samplesNS"]) == 9 and row["medianNS"] == statistics.median(row["samplesNS"])
    paired[order] = {(row["kernel"], row["name"]): row for row in found}
ratios = {name: geomean(paired[order][name, "wago"]["medianNS"] /
                          paired[order][name, "gp4"]["medianNS"]
                          for order in ("forward", "reverse")) for name in names}
print(json.dumps({"runtime": "wago", "all24": round(geomean(ratios.values()), 3),
                  "scanners": round(geomean(ratios[name] for name in scanners), 3),
                  "belowParity": sum(ratios[name] < 1 for name in scanners)}, sort_keys=True))
