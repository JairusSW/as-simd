"""Test work scheduling in the 32-byte XXH64 accumulator loop."""

import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]
SOURCE = Path("corpora/xxhash64")
OUT = Path("build/xxh-stripe")
PROFILES = ("plain", "control", "hand", "preload", "unroll2", "unroll4", "premultiply", "gp-vector-load", "auto", "auto4")
PIPELINE = ("plain", "control", "hand", "auto2", "auto4", "early2", "early4", "mixed2", "mixed4")


def stripe(offset, schedule):
    states = "abcd"
    if schedule == "premultiply":
        loads = [
            f"const low = i64x2.mul(v128.load(src, {offset}), i64x2.splat(p2));",
            f"const high = i64x2.mul(v128.load(src, {offset + 16}), i64x2.splat(p2));",
        ]
        results = [f"rotl<u64>({state} + i64x2.extract_lane({'low' if i < 2 else 'high'}, {i % 2}), 31) * p1"
                   for i, state in enumerate(states)]
    elif schedule == "gp-vector-load":
        loads = [f"const low = v128.load(src, {offset});", f"const high = v128.load(src, {offset + 16});"]
        results = [f"round({state}, i64x2.extract_lane({'low' if i < 2 else 'high'}, {i % 2}))"
                   for i, state in enumerate(states)]
    else:
        loads = [f"const {state}Word = load<u64>(src, {offset + 8 * i});" for i, state in enumerate(states)]
        results = [f"round({state}, {state}Word)" for state in states]
    return ["{", *loads, *(f"{state} = {result};" for state, result in zip(states, results)), "}"]


def replace(hash_source, mode):
    start = hash_source.index("    let ab = ")
    stop = hash_source.index("    hash = rotl", start)
    width = {"unroll2": 2, "unroll4": 4}.get(mode, 1)
    lines = []
    if width > 1:
        step = 32 * width
        lines.append(f"while (remaining >= {step}) {{")
        for i in range(width):
            lines.extend(stripe(32 * i, mode))
        lines.extend((f"src += {step};", f"remaining -= {step};", "}"))
    lines.append("while (remaining >= 32) {")
    lines.extend(stripe(0, mode))
    lines.extend(("src += 32;", "remaining -= 32;", "}"))
    return hash_source[:start] + "".join(f"    {line}\n" for line in lines) + hash_source[stop:]


def main():
    os.chdir(ROOT)
    architecture = sys.argv[1] if len(sys.argv) > 1 else "x64"
    engine = sys.argv[2] if len(sys.argv) > 2 else "v8"
    pipeline = os.environ.get("AS_SIMD_XXH_STRIPE_SUITE") == "pipeline"
    profiles = PIPELINE if pipeline else PROFILES
    directory = (Path("build/xxh-stripe-pipeline") if pipeline else OUT) / f"{architecture}-{engine}"
    source = (SOURCE / "hash.ts").read_text()
    bench = (SOURCE / "bench.ts").read_text()
    env = {key: value for key, value in os.environ.items() if not key.startswith("AS_SIMD_")}
    env.update(AS_SIMD_TARGET=architecture, AS_SIMD_ENGINE=engine)
    for mode in profiles:
        stage = directory / ("source" if pipeline else mode)
        stage.mkdir(parents=True, exist_ok=True)
        (stage / "hash.ts").write_text(source if pipeline or mode in ("plain", "control", "hand", "auto", "auto4") else replace(source, mode))
        (stage / "bench.ts").write_text(bench)
        selected = env.copy()
        transformed = mode not in ("plain", "hand") if pipeline else mode in ("control", "auto", "auto4")
        flags = ["--transform", "./transform"] if transformed else []
        if mode == "control":
            selected["AS_SIMD_WORD_RECURRENCE_STRIPES"] = "0"
        if mode == "auto4":
            selected["AS_SIMD_WORD_RECURRENCE_STRIPES"] = "4"
        if pipeline and mode.startswith(("auto", "early", "mixed")):
            selected["AS_SIMD_WORD_RECURRENCE_STRIPES"] = mode.removeprefix("auto")
        if engine == "wago":
            flags += ["--exportRuntime"]
        for entry in ("hash", "bench"):
            subprocess.run(["node_modules/.bin/asc", stage / (entry + ".ts"), "--config", "none", "-O3",
                            "--enable", "simd", "--use", "GP_PAIRS=" + ("2" if mode == "hand" else "0"),
                            *flags, "-o", directory / f"{entry}-{mode}.wasm"], check=True, env=selected)
    if pipeline:
        for mode in profiles[3:]:
            assert (directory / f"bench-{mode}.wasm").read_bytes() != (directory / "bench-control.wasm").read_bytes()
    elif architecture == "x64" and engine == "wago":
        assert (directory / "bench-auto.wasm").read_bytes() != (directory / "bench-control.wasm").read_bytes()
    subprocess.run(["node", "corpora/xxhash64/check.mjs",
                    *(directory / f"hash-{mode}.wasm" for mode in profiles)], check=True)


if __name__ == "__main__":
    main()
