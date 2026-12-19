#!/usr/bin/env python3
"""Verify and summarize the untargeted SIMD scanner screen on Ryzen."""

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

names = set(manifest["names"])
scanners = set(manifest["scanners"])
assert len(names) == 24 and len(scanners) == 11 and scanners < names
hashes = {name: manifest["sha256"][name + ".wasm"] for name in manifest["modules"]}
input_hash = manifest["sha256"]["input.bin"]


def rows(file):
    return [json.loads(line) for line in (root / file).read_text().splitlines()]


def geomean(values):
    values = list(values)
    return math.exp(statistics.mean(map(math.log, values)))


v8 = {}
for order in ("forward", "reverse"):
    found = rows("v8-" + order + ".jsonl")
    assert len(found) == 24 and {row["name"] for row in found} == names
    for row in found:
        assert row["arch"] == "x64" and row["length"] == 1048576
        assert row["inputSha256"] == input_hash
        assert row["moduleSha256"] == ([hashes["implicit-control"], hashes["implicit"]]
                                       if order == "forward" else [hashes["implicit"], hashes["implicit-control"]])
        assert len(row["samples"]) == 9 and all(len(pair) == 2 for pair in row["samples"])
        assert math.isclose(row["median"], statistics.median(a / b for a, b in row["samples"]))
    v8[order] = {row["name"]: row for row in found}
v8_ratios = {name: math.sqrt(v8["forward"][name]["median"] / v8["reverse"][name]["median"])
             for name in names}

wago = {}
for order in ("forward", "reverse"):
    found = rows("wago-" + order + ".jsonl")
    assert len(found) == 96 and {(row["kernel"], row["name"]) for row in found} == {
        (name, profile) for name in names for profile in ("plain", "hand", "wago", "control")}
    for row in found:
        assert row["arch"] == "amd64" and row["size"] == 1048576 and row["order"] == order
        assert row["inputSha256"] == input_hash and row["sha256"] == hashes[row["name"] if row["name"]
            in ("plain", "hand") else "implicit" if row["name"] == "wago" else "implicit-control"]
        assert row["wagoRevision"] == manifest["wagoRevision"]
        assert len(row["samplesNS"]) == 9 and row["medianNS"] == statistics.median(row["samplesNS"])
    wago[order] = {(row["kernel"], row["name"]): row for row in found}
wago_ratios = {name: geomean(wago[order][name, "control"]["medianNS"] /
                               wago[order][name, "wago"]["medianNS"]
                               for order in ("forward", "reverse")) for name in names}

jsc = {}
for order in ("forward", "reverse"):
    found = rows("jsc-" + order + ".jsonl")
    assert len(found) == 11 and {row["kernel"] for row in found} == scanners
    for row in found:
        assert row["length"] == 1048576 and len(row["samples"]) == 9
        assert all(len(pair) == 2 for pair in row["samples"])
        assert row["modules"] == (["modules/implicit-control.wasm", "modules/implicit.wasm"]
                                  if order == "forward" else ["modules/implicit.wasm", "modules/implicit-control.wasm"])
    jsc[order] = {row["kernel"]: row for row in found}
jsc_ratios = {name: math.sqrt(
    statistics.median(a / b for a, b in jsc["forward"][name]["samples"]) /
    statistics.median(a / b for a, b in jsc["reverse"][name]["samples"])) for name in scanners}

for engine, ratios in (("V8", v8_ratios), ("JavaScriptCore", jsc_ratios), ("Wago", wago_ratios)):
    summary = {"engine": engine, "scanners": round(geomean(ratios[name] for name in scanners), 3),
               "belowParity": sum(ratios[name] < 1 for name in scanners)}
    if len(ratios) == 24:
        summary["all24"] = round(geomean(ratios.values()), 3)
        summary["other13"] = round(geomean(ratios[name] for name in names - scanners), 3)
    print(json.dumps(summary, sort_keys=True))
