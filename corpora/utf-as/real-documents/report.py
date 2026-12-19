#!/usr/bin/env python3
"""Summarize paired, order-reversed complete-document UTF measurements."""

import argparse
import json
import math
from pathlib import Path


def records(path):
    with path.open() as stream:
        return [json.loads(line) for line in stream]


def paired(directory, runtime, pair):
    ratios = {"decode": [], "encode": []}
    for fixture in ("json", "html"):
        prefix = f"{runtime}-{fixture}-{pair}"
        forward = records(directory / f"{prefix}-forward.jsonl")
        reverse = records(directory / f"{prefix}-reverse.jsonl")
        assert len(forward) == len(reverse) == (6 if fixture == "json" else 8)
        for first, second in zip(forward, reverse):
            assert (first["payload"], first["decode"], first["inputSha256"]) == (
                second["payload"], second["decode"], second["inputSha256"]
            )
            assert first["moduleSha256"] == second["moduleSha256"][::-1]
            assert first["median"] > 0 and second["median"] > 0
            direction = "decode" if first["decode"] else "encode"
            ratios[direction].append(math.sqrt(first["median"] / second["median"]))
    return {
        direction: math.exp(sum(map(math.log, values)) / len(values))
        for direction, values in ratios.items()
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    print("runtime,pair,decode,encode,both")
    for runtime in ("node", "bun"):
        for pair in ("stock-portable", "portable-default", "stock-default"):
            if not (args.directory / f"{runtime}-json-{pair}-forward.jsonl").exists():
                continue
            result = paired(args.directory, runtime, pair)
            both = math.sqrt(result["decode"] * result["encode"])
            print(f"{runtime},{pair},{result['decode']:.3f},{result['encode']:.3f},{both:.3f}")


if __name__ == "__main__":
    main()
