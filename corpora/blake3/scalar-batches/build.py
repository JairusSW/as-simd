"""Compare scalar batch schedules for the pinned SIMD hasher."""

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = Path("build/blake-scalar-batches")
REVISION = "1b4ce1f73a82524a6a8c42975de998621a0eb56d"
PROFILES = ("plain-simd", "upstream-swar", "packed-control", "scalar-calls", "scalar-local", "scalar-pair",
            "control-wago", "control-jsc", "auto-v8", "auto-wago", "auto-jsc")
PERMUTE = (2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8)
BATCHES = (2, 4, 5)
# The full hasher imports the scalar backend. An isolated compressor export
# needs to put it in the parser's source graph explicitly.
GUARD_EXPORTS = (
    'export { compress2Chunks, compress4Chunks, compress5Chunks } from "./upstream/compress_simd";\n'
    'export { compressCV } from "./upstream/compress";\n'
)


def steps(lane, quarter, diagonal, x, y):
    def state(row, offset):
        return f"v{lane}_{row * 4 + (quarter + offset * diagonal) % 4}"

    a, b, c, d = (state(row, row) for row in range(4))
    return (
        f"{a} += {b} + m{lane}_{x};",
        f"{d} = rotr<u32>({d} ^ {a}, 16);",
        f"{c} += {d};",
        f"{b} = rotr<u32>({b} ^ {c}, 12);",
        f"{a} += {b} + m{lane}_{y};",
        f"{d} = rotr<u32>({d} ^ {a}, 8);",
        f"{c} += {d};",
        f"{b} = rotr<u32>({b} ^ {c}, 7);",
    )


def compress(lanes):
    lines = [f"function compressGp{lanes}(src: usize, key: usize, counter: u64, mode: u32, dst: usize): void {{"]
    for lane in range(lanes):
        lines.extend(f"let v{lane}_{i} = load<u32>(key, {4 * i});" for i in range(8))
        lines.append(f"const counter{lane} = counter + {lane};")
    lines.extend(("for (let block: usize = 0; block < 16; ++block) {",
                  "const ptr = src + block * BLOCK_LEN;",
                  "const flags = mode | (block == 0 ? FLAG_CHUNK_START : 0) | (block == 15 ? FLAG_CHUNK_END : 0);"))
    for lane in range(lanes):
        lines.extend(f"let v{lane}_{i+8} = IV{i};" for i in range(4))
        lines += [f"let v{lane}_12 = <u32>counter{lane};", f"let v{lane}_13 = <u32>(counter{lane} >> 32);",
                  f"let v{lane}_14 = BLOCK_LEN;", f"let v{lane}_15 = flags;"]
        lines.extend(f"const m{lane}_{i} = load<u32>(ptr, {1024 * lane + 4 * i});" for i in range(16))
    schedule = tuple(range(16))
    for _ in range(7):
        for half in range(2):
            for quarter in range(4):
                offset = half * 8 + quarter * 2
                for group in zip(*(steps(lane, quarter, half, *schedule[offset:offset+2]) for lane in range(lanes))):
                    lines.extend(group)
        schedule = tuple(schedule[i] for i in PERMUTE)
    for lane in range(lanes):
        lines.extend(f"v{lane}_{i} ^= v{lane}_{i+8};" for i in range(8))
    lines.append("}")
    for lane in range(lanes):
        lines.extend(f"store<u32>(dst, v{lane}_{i}, {32 * lane + 4 * i});" for i in range(8))
    return "\n".join(lines + ["}"])


def scalarize(source, profile):
    chunk_guard = """
  const inputEnd = u64(chunkDataPtr) + COUNT * CHUNK_LEN;
  const keyEnd = u64(keyPtr) + 32;
  const outEnd = u64(outCvs) + COUNT * 32;
  const limit = u64(memory.size()) << 16;
  if (inputEnd <= limit && keyEnd <= limit && outEnd <= limit &&
      (inputEnd <= outCvs || outEnd <= chunkDataPtr) &&
      (keyEnd <= outCvs || outEnd <= keyPtr)) {
    BODY
    return;
  }
"""
    if profile == "scalar-calls":
        helpers = '''
import { compressCV as compressScalarCV } from "./compress";
function compressGp1(src: usize, key: usize, counter: u64, mode: u32, dst: usize): void {
  memory.copy(dst, key, 32);
  for (let block: usize = 0; block < 16; ++block) {
    const flags = mode | (block == 0 ? FLAG_CHUNK_START : 0) | (block == 15 ? FLAG_CHUNK_END : 0);
    compressScalarCV(dst, src + block * BLOCK_LEN, counter, BLOCK_LEN, flags, dst);
  }
}
'''
    else:
        helpers = compress(1)
    if profile == "scalar-pair":
        helpers += "\n" + compress(2)
    for count in BATCHES:
        width = 2 if profile == "scalar-pair" else 1
        callers = []
        for chunk in range(0, count, width):
            size = min(width, count - chunk)
            callers.append(f"compressGp{size}(chunkDataPtr + {chunk * 1024}, keyPtr, baseCounter + {chunk}, modeFlags, outCvs + {chunk * 32});")
        guard = chunk_guard.replace("COUNT", str(count)).replace("BODY", "\n    ".join(callers))
        start = source.index(f"export function compress{count}Chunks(")
        body = source.index("): void {", start) + len("): void {")
        source = source[:body] + guard + source[body:]
    return source + "\n" + helpers + "\n"


def guard_source(target, archive):
    upstream = target / "upstream"
    if not (upstream / "compress_simd.ts").is_file():
        upstream.mkdir(parents=True, exist_ok=True)
        subprocess.run(["tar", "-xf", "-", "-C", upstream, "--strip-components", "2"], input=archive, check=True)
    test = target / "guards.ts"
    test.write_text(GUARD_EXPORTS)
    return test


def main():
    os.chdir(ROOT)
    checkout = sys.argv[1] if len(sys.argv) > 1 else "../blake-as"
    archive = subprocess.check_output(["git", "-C", checkout, "archive", REVISION, "assembly/blake3"])
    entry = Path("corpora/blake3/entry.ts").read_bytes()
    env = {key: value for key, value in os.environ.items() if not key.startswith("AS_SIMD_")}
    guards_only = "--guards-only" in sys.argv[2:]
    arm = "--arm64" in sys.argv[2:]
    portable = "--portable" in sys.argv[2:]
    assert not (arm and portable)
    arch = "arm64" if arm else "x64"
    out = Path("build/blake-scalar-portable") if portable else Path("build/blake-scalar-arm64") if arm else OUT
    arm_modes = {"arm-calls": "calls", "arm-local": "local", "arm-calls-wago": "calls", "arm-local-wago": "local"}
    portable_modes = {"packed-control": "0", "portable-default": None, "portable-calls": "calls", "portable-local": "local"}
    profiles = (("plain-simd", "upstream-swar", *portable_modes) if portable else
                ("plain-simd", "upstream-swar", "packed-control", "control-wago", *arm_modes) if arm else PROFILES)
    for profile in (() if guards_only else profiles):
        target = out / profile
        upstream = target / "upstream"
        upstream.mkdir(parents=True, exist_ok=True)
        subprocess.run(["tar", "-xf", "-", "-C", upstream, "--strip-components", "2"], input=archive, check=True)
        upstream_swar = profile == "upstream-swar"
        native = entry.replace(b"  if (USE_SWAR) hashSWAR(input, length, output);\n  else ", b"  ")
        assert native != entry
        (target / "entry.ts").write_bytes(entry if upstream_swar else native)
        if profile.startswith("scalar-"):
            compressor = upstream / "compress_simd.ts"
            compressor.write_text(scalarize(compressor.read_text(), profile))
        use_scalar = profile != "plain-simd"
        packed = profile not in ("plain-simd", "upstream-swar")
        flags = ["--transform", "./transform", "--exportRuntime"] if packed else []
        if upstream_swar:
            flags += ["--use", "USE_SWAR=1"]
        engine = profile.split("-")[-1] if profile.startswith(("control-", "auto-")) or profile.endswith("-wago") else "v8"
        settings = dict(env, AS_SIMD_TARGET=arch, AS_SIMD_ENGINE=engine)
        if not arm and not portable:
            settings["AS_SIMD_WORD_ARITHMETIC"] = "1"
        if profile in arm_modes:
            settings["AS_SIMD_BLAKE_SCALAR_BATCH"] = arm_modes[profile]
            settings["AS_SIMD_OPTIMIZE_DEBUG"] = "1"
        elif not profile.startswith("auto-"):
            settings["AS_SIMD_BLAKE_SCALAR_BATCH"] = "0"
        else:
            settings["AS_SIMD_OPTIMIZE_DEBUG"] = "1"
        if portable:
            settings = dict(env)
            if packed and portable_modes[profile] is not None:
                settings["AS_SIMD_BLAKE_SCALAR_BATCH"] = portable_modes[profile]
        subprocess.run(["node_modules/.bin/asc", target / "entry.ts", "--config", "none", "--enable", "bulk-memory",
                        "--disable" if use_scalar else "--enable", "simd", "-O3", *flags,
                        "-o", out / (profile + ".wasm")], check=True, env=settings)
    if portable:
        if not guards_only:
            assert (out / "portable-default.wasm").read_bytes() == (out / "portable-calls.wasm").read_bytes()
            assert (out / "portable-default.wasm").read_bytes() != (out / "packed-control.wasm").read_bytes()
        test = guard_source(out / "packed-control", archive)
        for label in ("control", "portable-default", "portable-local"):
            settings = dict(env)
            if label != "portable-default":
                settings["AS_SIMD_BLAKE_SCALAR_BATCH"] = "0" if label == "control" else "local"
            subprocess.run(["node_modules/.bin/asc", test, "--config", "none", "--enable", "bulk-memory",
                            "--disable", "simd", "-O3", "--exportRuntime", "--transform", "./transform",
                            "-o", out / f"guards-{label}.wasm"], check=True, env=settings)
        subprocess.run(["node", "corpora/blake3/scalar-batches/check-guards.mjs",
                        out, "portable-default", "portable-local"], check=True)
        subprocess.run(["node", "corpora/blake3/scalar-batches/check.mjs",
                        test.parent / "upstream"], check=True)
        if not guards_only:
            subprocess.run(["node", "corpora/blake3/run.mjs", out, "check", "scalar-portable"], check=True)
        return
    if arm:
        test = guard_source(out / "packed-control", archive)
        guards = {"control": "0", "arm-calls": "calls", "arm-local": "local"}
        for label, mode in guards.items():
            settings = dict(env, AS_SIMD_TARGET=arch, AS_SIMD_ENGINE="v8", AS_SIMD_BLAKE_SCALAR_BATCH=mode)
            subprocess.run(["node_modules/.bin/asc", test, "--config", "none", "--enable", "bulk-memory",
                            "--disable", "simd", "-O3", "--exportRuntime", "--transform", "./transform",
                            "-o", out / f"guards-{label}.wasm"], check=True, env=settings)
        subprocess.run(["node", "corpora/blake3/scalar-batches/check-guards.mjs", out, "arm-calls", "arm-local"], check=True)
        if not guards_only:
            subprocess.run(["node", "corpora/blake3/run.mjs", out, "check", "scalar-arm64"], check=True)
        return
    for engine in ("v8", "wago", "jsc"):
        test = guard_source(OUT / f"auto-{engine}", archive)
        for profile in ("control", "auto"):
            settings = dict(env, AS_SIMD_TARGET="x64", AS_SIMD_ENGINE=engine, AS_SIMD_WORD_ARITHMETIC="1")
            if profile == "control":
                settings["AS_SIMD_BLAKE_SCALAR_BATCH"] = "0"
            subprocess.run(["node_modules/.bin/asc", test, "--config", "none", "--enable", "bulk-memory",
                            "--disable", "simd", "-O3", "--transform", "./transform",
                            "-o", OUT / f"guards-{engine}-{profile}.wasm"], check=True, env=settings)
    subprocess.run(["node", "corpora/blake3/scalar-batches/check-guards.mjs", OUT], check=True)
    if guards_only:
        return
    for engine, baseline in (("v8", "packed-control"), ("wago", "control-wago"), ("jsc", "control-jsc")):
        assert (OUT / f"auto-{engine}.wasm").read_bytes() != (OUT / f"{baseline}.wasm").read_bytes()
    subprocess.run(["node", "corpora/blake3/run.mjs", OUT, "check", "scalar-batches"], check=True)
    subprocess.run(["node", "corpora/blake3/scalar-batches/check.mjs", OUT / "plain-simd/upstream"], check=True)


if __name__ == "__main__":
    main()
