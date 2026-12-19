#!/usr/bin/env python3
"""Verify and summarize the portable scalar window schedule capture."""

import hashlib
import json
import math
import sys
from pathlib import Path


def read_lines(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def main(root):
    manifest = json.loads((root / "manifest.json").read_text())
    hashes = manifest["files"]
    for name, digest in hashes.items():
        assert hashlib.sha256((root / name).read_bytes()).hexdigest() == digest, name
    input_hash = hashes["input.json"]
    expected_names = None
    print("runtime,candidate,horizontal_max,cohort")
    for runtime in ("node", "bun"):
        for candidate in ("separate", "half-range", "guarded", "multiply"):
            tag = "" if candidate == "separate" else "-half" if candidate == "half-range" else f"-{candidate}"
            forward = read_lines(root / f"{runtime}{tag}-forward.jsonl")
            reverse = read_lines(root / f"{runtime}{tag}-reverse.jsonl")
            names = [row["name"] for row in forward]
            assert len(names) == len(set(names)) == 24
            if expected_names is None:
                expected_names = names
            assert names == expected_names == [row["name"] for row in reverse]
            ratios = {}
            for first, second in zip(forward, reverse):
                assert first["arch"] == second["arch"] == "arm64"
                assert first["length"] == second["length"] == 1048576
                assert first["inputSha256"] == second["inputSha256"] == input_hash
                modules = [hashes["default.wasm"], hashes[candidate + ".wasm"]]
                assert first["moduleSha256"] == modules
                assert second["moduleSha256"] == modules[::-1]
                for row in (first, second):
                    assert len(row["samples"]) == 9
                    median = sorted(a / b for a, b in row["samples"])[4]
                    assert math.isclose(row["median"], median, rel_tol=1e-12)
                ratios[first["name"]] = math.sqrt(first["median"] / second["median"])
            cohort = math.exp(sum(map(math.log, ratios.values())) / len(ratios))
            print(f"{runtime},{candidate},{ratios['morphologyHorizontalMax']:.3f},{cohort:.3f}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: report-window-scalar.py <extracted/window-screen>")
    main(Path(sys.argv[1]))
