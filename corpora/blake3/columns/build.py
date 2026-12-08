"""Compare horizontal BLAKE3 compression within the upstream hasher."""

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
REVISION = "1b4ce1f73a82524a6a8c42975de998621a0eb56d"
OUT = Path("build/blake-columns")
PROFILES = ("plain-simd", "upstream-swar", "lane-loads", "message-shuffle",
            "stationary-b", "tail-columns", "auto-control", "auto-columns", "auto-tail")


def packed(words):
    sources = sorted({word // 4 for word in words})
    if len(sources) <= 2:
        left, right = sources[0], sources[-1]
        indices = [word % 4 + (4 if word // 4 != left else 0) for word in words]
        return shuffle(f"m{left}", f"m{right}", indices)
    first = set(sources[:2])
    a, b = sources[0] * 4, sources[2] * 4
    left = packed([word if word // 4 in first else a for word in words])
    right = packed([b if word // 4 in first else word for word in words])
    return shuffle(left, right, [i + (0 if word // 4 in first else 4) for i, word in enumerate(words)])


def shuffle(left, right, indices):
    return f"v128.shuffle<i32>({left}, {right}, {', '.join(map(str, indices))})"


def rotate(name, steps):
    return shuffle(name, name, [(lane + steps) % 4 for lane in range(4)])


def half_round(x, y):
    return [
        f"a = i32x4.add(i32x4.add(a, b), {x});",
        "d = columnRotate16(v128.xor(d, a));",
        "c = i32x4.add(c, d);",
        "b = columnRotate12(v128.xor(b, c));",
        f"a = i32x4.add(i32x4.add(a, b), {y});",
        "d = columnRotate8(v128.xor(d, a));",
        "c = i32x4.add(c, d);",
        "b = columnRotate7(v128.xor(b, c));",
    ]


def vector_compress(source, profile):
    start = source.index("export function compressCV(")
    baseline = source[start:].replace("export function compressCV(", "function scalarCompressCV(", 1)
    signature = source[start:source.index("  let v0:", start)]
    rotate_rows = [0, 1, 2, 3] if profile != "stationary-b" else [-1, 0, 1, 2]
    lines = [
        # Keep scalar partial writes at the end of linear memory.
        "if (u64(outCVPtr) + 32 > (u64(memory.size()) << 16)) {",
        "  scalarCompressCV(cvPtr, blockPtr, counter, blockLen, flags, outCVPtr);",
        "  return;",
        "}",
        "let a = v128.load(cvPtr);",
        "let b = v128.load(cvPtr, 16);",
        "let c = i32x4(<i32>IV0, <i32>IV1, <i32>IV2, <i32>IV3);",
        "let d = i32x4(<i32>counter, <i32>(counter >> 32), <i32>blockLen, <i32>flags);",
    ]
    if profile in ("lane-loads", "tail-columns"):
        lines += [f"const m{i} = load<i32>(blockPtr, {4*i});" for i in range(16)]

        def message(words):
            return "i32x4(" + ", ".join(f"m{word}" for word in words) + ")"
    else:
        lines += [f"const m{i} = v128.load(blockPtr, {16*i});" for i in range(4)]
        message = packed

    permute = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8]
    schedule = list(range(16))
    for index in range(7):
        lines.append(f"// Round {index}")
        lines += half_round(message(schedule[:8:2]), message(schedule[1:8:2]))
        lines += [f"{field} = {rotate(field, steps)};" for field, steps in zip("abcd", rotate_rows) if steps]
        shift = rotate_rows[0]
        diagonal = [schedule[8 + 2 * ((lane + shift) % 4) + half] for lane in range(4) for half in range(2)]
        lines += half_round(message(diagonal[::2]), message(diagonal[1::2]))
        lines += [f"{field} = {rotate(field, -steps)};" for field, steps in zip("abcd", rotate_rows) if steps]
        schedule = [schedule[i] for i in permute]
    lines += ["v128.store(outCVPtr, v128.xor(a, c));", "v128.store(outCVPtr, v128.xor(b, d), 16);"]
    return source[:start] + baseline + "\n" + signature + "\n".join("  " + line for line in lines) + "\n}\n"


def main():
    os.chdir(ROOT)
    checkout = sys.argv[1] if len(sys.argv) > 1 else "../blake-as"
    archive = subprocess.check_output(["git", "-C", checkout, "archive", REVISION, "assembly/blake3"])
    entry = Path("corpora/blake3/entry.ts").read_bytes()
    rotations = Path("corpora/blake3/columns/rotations.ts").read_text()
    env = {k: v for k, v in os.environ.items() if not k.startswith("AS_SIMD_")}
    append_check = b'\nexport { compressCV } from "./upstream/compress";\n'
    for profile in PROFILES:
        target = OUT / profile
        upstream = target / "upstream"
        upstream.mkdir(parents=True, exist_ok=True)
        subprocess.run(["tar", "-xf", "-", "-C", upstream, "--strip-components", "2"], input=archive, check=True)
        automatic = profile.startswith("auto-")
        if automatic:
            native_entry = entry.replace(b'  if (USE_SWAR) hashSWAR(input, length, output);\n  else ',
                                         b'  ')
            assert native_entry != entry
            (target / "entry.ts").write_bytes(native_entry + append_check)
        else:
            (target / "entry.ts").write_bytes(entry + append_check)
        if profile in ("lane-loads", "message-shuffle", "stationary-b", "tail-columns"):
            compressor = upstream / "compress.ts"
            compressor.write_text(vector_compress(compressor.read_text(), profile) + rotations)
        if profile == "tail-columns":
            chunks = upstream / "compress_simd.ts"
            data = chunks.read_text()
            start = data.index("export function compress2Chunks(")
            body = data.index("): void {", start) + len("): void {")
            probe = "\n  if (compressTwoByColumns(chunkDataPtr, keyPtr, baseCounter, modeFlags, outCvs)) return;"
            chunks.write_text(data[:body] + probe + data[body:] + "\n" +
                              Path("corpora/blake3/columns/two-chunks.ts").read_text())
        scalar = profile == "upstream-swar"
        args = [
            "node_modules/.bin/asc", str(target / "entry.ts"), "--config", "none",
            "--enable", "bulk-memory", "--disable" if scalar else "--enable", "simd",
            "-O3", "-o", str(OUT / (profile + ".wasm")),
        ]
        selected = env.copy()
        if automatic:
            args += ["--transform", "./transform"]
            selected.update(AS_SIMD_TARGET="x64", AS_SIMD_ENGINE="jsc",
                            AS_SIMD_BLAKE_COLUMNS={"auto-control": "0", "auto-columns": "block", "auto-tail": "1"}[profile])
        else:
            args += ["--use", f"USE_SWAR={int(scalar)}"]
        subprocess.run(args, check=True, env=selected)
        if profile in ("auto-control", "auto-tail"):
            check = target / "check-tail.ts"
            check.write_bytes((target / "entry.ts").read_bytes() +
                              b'export { compress2Chunks } from "./upstream/compress_simd";\n')
            check_args = args.copy()
            check_args[1] = str(check)
            check_args[check_args.index("-o") + 1] = str(OUT / (profile + "-check-tail.wasm"))
            subprocess.run(check_args, check=True, env=selected)
        if profile == "auto-tail":
            default_args = args.copy()
            default_wasm = OUT / "default.wasm"
            default_args[default_args.index("-o") + 1] = str(default_wasm)
            selected.pop("AS_SIMD_BLAKE_COLUMNS")
            subprocess.run(default_args, check=True, env=selected)
            assert default_wasm.read_bytes() == (OUT / "auto-tail.wasm").read_bytes()
    assert len({(OUT / f"auto-{name}.wasm").read_bytes() for name in ("control", "columns", "tail")}) == 3
    subprocess.run(["node", "corpora/blake3/run.mjs", OUT, "check", "columns"], check=True)
    subprocess.run(["node", "corpora/blake3/run.mjs", OUT, "check", "columns-auto"], check=True)
    subprocess.run(["node", "corpora/blake3/columns/check.mjs", OUT, *PROFILES], check=True)
    subprocess.run(["node", "corpora/blake3/columns/check-shape.mjs", OUT / "plain-simd/upstream"], check=True)
    subprocess.run(["node", "corpora/blake3/columns/check-tail.mjs", OUT / "auto-control-check-tail.wasm",
                    OUT / "auto-tail-check-tail.wasm"], check=True)


if __name__ == "__main__":
    main()
