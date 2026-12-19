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


def v8_ratios(prefix, calls):
    paired = {}
    for order in ("forward", "reverse"):
        found = rows(prefix + "v8-" + order + ".jsonl")
        assert len(found) == 24 and {row["name"] for row in found} == names
        for row in found:
            assert row["arch"] == "x64" and row["length"] == 1048576 and row["callsPerRound"] == calls
            assert row["inputSha256"] == input_hash
            assert row["moduleSha256"] == ([hashes["implicit-control"], hashes["implicit"]]
                                           if order == "forward" else [hashes["implicit"], hashes["implicit-control"]])
            assert len(row["samples"]) == 9 and all(len(pair) == 2 for pair in row["samples"])
            assert math.isclose(row["median"], statistics.median(a / b for a, b in row["samples"]))
        paired[order] = {row["name"]: row for row in found}
    return {name: math.sqrt(paired["forward"][name]["median"] / paired["reverse"][name]["median"])
            for name in names}


def wago_ratios(prefix, calls):
    paired = {}
    for order in ("forward", "reverse"):
        found = rows(prefix + "wago-" + order + ".jsonl")
        assert len(found) == 96 and {(row["kernel"], row["name"]) for row in found} == {
            (name, profile) for name in names for profile in ("plain", "hand", "wago", "control")}
        for row in found:
            assert row["arch"] == "amd64" and row["size"] == 1048576 and row["order"] == order
            assert row["calls"] == calls and row["inputSha256"] == input_hash
            module = {"wago": "implicit", "control": "implicit-control"}.get(row["name"], row["name"])
            assert row["sha256"] == hashes[module] and row["wagoRevision"] == manifest["wagoRevision"]
            assert len(row["samplesNS"]) == 9 and row["medianNS"] == statistics.median(row["samplesNS"])
        paired[order] = {(row["kernel"], row["name"]): row for row in found}
    return {name: geomean(paired[order][name, "control"]["medianNS"] /
                          paired[order][name, "wago"]["medianNS"]
                          for order in ("forward", "reverse")) for name in names}


def jsc_ratios(prefix, calls):
    paired = {}
    for order in ("forward", "reverse"):
        found = rows(prefix + "jsc-" + order + ".jsonl")
        assert len(found) == 11 and {row["kernel"] for row in found} == scanners
        for row in found:
            assert row["length"] == 1048576 and row["calls"] == calls and len(row["samples"]) == 9
            assert all(len(pair) == 2 for pair in row["samples"])
            assert row["modules"] == (["modules/implicit-control.wasm", "modules/implicit.wasm"]
                                      if order == "forward" else ["modules/implicit.wasm", "modules/implicit-control.wasm"])
        paired[order] = {row["kernel"]: row for row in found}
    return {name: math.sqrt(
        statistics.median(a / b for a, b in paired["forward"][name]["samples"]) /
        statistics.median(a / b for a, b in paired["reverse"][name]["samples"])) for name in scanners}


for capture in manifest["captures"]:
    for engine, ratios in (("V8", v8_ratios(capture["prefix"], capture["calls"])),
                           ("JavaScriptCore", jsc_ratios(capture["prefix"], capture["calls"])),
                           ("Wago", wago_ratios(capture["prefix"], capture["calls"]))):
        summary = {"capture": capture["name"], "engine": engine,
                   "scanners": round(geomean(ratios[name] for name in scanners), 3),
                   "belowParity": sum(ratios[name] < 1 for name in scanners)}
        if len(ratios) == 24:
            summary["all24"] = round(geomean(ratios.values()), 3)
            summary["other13"] = round(geomean(ratios[name] for name in names - scanners), 3)
        print(json.dumps(summary, sort_keys=True))

for sweep in manifest.get("sweeps", []):
    paired = {}
    profiles = set(sweep["profiles"])
    for order in ("forward", "reverse"):
        found = rows(sweep["name"] + "-wago-" + order + ".jsonl")
        assert len(found) == 24 * len(profiles)
        assert {(row["kernel"], row["name"]) for row in found} == {
            (name, profile) for name in names for profile in profiles}
        for row in found:
            assert row["arch"] == "amd64" and row["size"] == 1048576 and row["order"] == order
            assert row["calls"] == 4
            assert row["inputSha256"] == input_hash and row["wagoRevision"] == manifest["wagoRevision"]
            module = {"wago": "implicit", "control": "implicit-control"}.get(row["name"], row["name"])
            assert row["sha256"] == hashes[module]
            assert len(row["samplesNS"]) == 9 and row["medianNS"] == statistics.median(row["samplesNS"])
        paired[order] = {(row["kernel"], row["name"]): row for row in found}
    for profile in sweep["candidates"]:
        ratios = {name: geomean(paired[order][name, "control"]["medianNS"] /
                                paired[order][name, profile]["medianNS"]
                                for order in ("forward", "reverse")) for name in names}
        print(json.dumps({"sweep": sweep["name"], "profile": profile,
                          "all24": round(geomean(ratios.values()), 3),
                          "scanners": round(geomean(ratios[name] for name in scanners), 3),
                          "belowParity": sum(ratios[name] < 1 for name in scanners)}, sort_keys=True))
