"""Build pinned BLAKE3 source with experimental schedules and automatic rotations."""

import os
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
REVISION = "8fe38da6d569e0366fe2de6a6b43bff4a56d49b9"
OUT = Path("build/corpora/blake3-schedules")
SUITES = {
    "schedule": ("stages", "quarters", "swizzle", "shift", "mixed"),
    "pressure": ("scratch", "scratch4", "shift8", "shift16"),
    "rotate": ("shift8", "rotate-auto-0", "rotate-auto-1"),
}


def schedule(text, width):
    def interleave(match):
        chains = [line.strip().rstrip(";").split(";") for line in match[0].splitlines()]
        assert all(len(chain) == 12 for chain in chains)
        return "".join(
            "    " + "; ".join(op.strip() for chain in chains for op in chain[i:i + width]) + ";\n"
            for i in range(0, 12, width)
        )

    cluster = "".join(rf"    r{i}=i32x4.add[^\n]+\n" for i in range(4))
    text, count = re.subn(cluster, interleave, text)
    assert count == 28
    return text


def use_scalar_rotations(text):
    for amount in (7, 12):
        text = re.sub(rf"\b(r[56])=rot{amount}v\(", rf"\1=gpRot{amount}v(", text)
        lanes = ", ".join(
            f"rotr<i32>(i32x4.extract_lane(v, {lane}), {amount})" for lane in range(4)
        )
        text += f"\n@inline function gpRot{amount}v(v: v128): v128 {{ return i32x4({lanes}); }}\n"
    return text


def spill_messages(text, step):
    def spill(match):
        setup, rounds = match[0].split("    // Round 0", 1)
        for word in range(0, 16, step):
            slot = 16 * word
            setup, count = re.subn(
                rf"let m{word}\s*= ([^;]+);", rf"v128.store(BENCH_SCRATCH, \1, {slot});", setup
            )
            assert count == 1
            rounds = re.sub(rf"\bm{word}\b", f"v128.load(BENCH_SCRATCH, {slot})", rounds)
        return setup + "    // Round 0" + rounds

    text, count = re.subn(r"export function compress[24]Chunks\([\s\S]+?\n\}", spill, text)
    assert count == 2
    return "const BENCH_SCRATCH = memory.data(256, 16);\n" + text


def use_vector_shifts(text, amounts):
    for amount in amounts:
        text, count = re.subn(
            rf"(@inline function rot{amount}v\(v: v128\): v128 \{{\n  return )v128.shuffle[^\n]+;",
            rf"\1v128.or(i32x4.shr_u(v, {amount}), i32x4.shl(v, {32 - amount}));",
            text,
        )
        assert count == 1
    return text


def edit_source(text, profile):
    if profile in ("stages", "quarters", "mixed"):
        text = schedule(text, 3 if profile == "quarters" else 1)
        return use_scalar_rotations(text) if profile == "mixed" else text
    if profile == "swizzle":
        return re.sub(
            r"v128.shuffle<u8>\(v, v, ([^\n]+)\);",
            r"i8x16.swizzle(v, i8x16(\1));",
            text,
        )
    if profile.startswith("shift"):
        return use_vector_shifts(text, (8, 16) if profile == "shift" else (int(profile[5:]),))
    if profile.startswith("scratch"):
        return spill_messages(text, 4 if profile == "scratch4" else 1)
    return text


def main():
    os.chdir(REPO)
    checkout, suite = sys.argv[1:3]
    archive = subprocess.check_output(["git", "-C", checkout, "archive", REVISION, "assembly/blake3"])
    entry = Path("corpora/blake3/entry.ts").read_bytes()
    env = {k: v for k, v in os.environ.items() if not k.startswith("AS_SIMD_")}
    for profile in ("plain-simd", "upstream-swar", *SUITES[suite]):
        target = OUT / profile
        upstream = target / "upstream"
        upstream.mkdir(parents=True, exist_ok=True)
        subprocess.run(["tar", "-xf", "-", "-C", upstream, "--strip-components", "2"], input=archive, check=True)
        (target / "entry.ts").write_bytes(entry)
        compressor = upstream / "compress_simd.ts"
        compressor.write_text(edit_source(compressor.read_text(), profile))
        scalar = profile == "upstream-swar"
        args = [
            "node_modules/.bin/asc", str(target / "entry.ts"), "--config", "none",
            "--enable", "bulk-memory", "--disable" if scalar else "--enable", "simd",
            "-O3", "--use", f"USE_SWAR={int(scalar)}", "-o", str(OUT / (profile + ".wasm")),
        ]
        build_env = env
        if profile.startswith("rotate-auto-"):
            args.extend(("--transform", "./transform"))
            build_env = {
                **env, "AS_SIMD_TARGET": "x64", "AS_SIMD_ENGINE": "v8",
                "AS_SIMD_ROTATE8_SHIFTS": profile.removeprefix("rotate-auto-"),
            }
        subprocess.run(args, check=True, env=build_env)
    subprocess.run(["node", "corpora/blake3/run.mjs", OUT, "check", suite], check=True)


if __name__ == "__main__":
    main()
