"""Build two hand-written transposes and the automatic equivalent."""

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
REVISION = "1b4ce1f73a82524a6a8c42975de998621a0eb56d"

OUT = Path("build/blake-transpose")
PROFILES = ("plain-simd", "upstream-swar", "direct-shuffle", "load-lanes", "target-control", "exact-batch", "auto-batch")
TREE_PROFILES = ("plain-simd", "upstream-swar", "target-control", "hand-tree", "auto-tree")
PARTIAL_PROFILES = ("plain-simd", "upstream-swar", "target-control", "hand-partial", "auto-partial")
THREE_PROFILES = ("plain-simd", "upstream-swar", "target-control", "hand-three", "auto-three")
PARENT_PROFILES = ("plain-simd", "upstream-swar", "target-control", "parent-pair", "parent-columns")
REMAINDER_PROFILES = ("plain-simd", "upstream-swar", "target-control", "hand-remainder",
                      "remainder-scalar", "remainder-mixed")
REMAINDER_DEFAULT_PROFILES = REMAINDER_PROFILES[:4] + ("remainder-auto",)


def transpose(source, profile):
    start = source.index("export function compress2Chunks(")
    end = source.index("    // Round 0", start)
    old = source.index("    const bp0", start)
    lines = ["const bp0 = c0 + blkOff, bp1 = c1 + blkOff;"]
    for group in range(4):
        if profile == "direct-shuffle":
            lines.extend(f"const {name}{group} = v128.load(bp{index}, {16 * group});"
                         for index, name in enumerate(("left", "right")))
        for lane in range(4):
            word = group * 4 + lane
            if profile == "direct-shuffle":
                value = f"v128.shuffle<i32>(left{group}, right{group}, {lane}, {lane+4}, {lane}, {lane+4})"
            else:
                lines.extend(f"const word{word}_{i} = load<i32>(bp{i}, {word * 4});" for i in range(2))
                value = f"i32x4(word{word}_0, word{word}_1, word{word}_0, word{word}_1)"
            lines.append(f"const m{word} = {value};")
    prefix = re.sub(r"  const c[23] = .*\n", "", source[start:old])
    return source[:start] + prefix + "".join(f"    {line}\n" for line in lines) + "\n" + source[end:]


def main():
    os.chdir(ROOT)
    checkout = sys.argv[1] if len(sys.argv) > 1 else "../blake-as"
    engine = sys.argv[2] if len(sys.argv) > 2 else "wago"
    mode = sys.argv[3] if len(sys.argv) > 3 else "transpose"
    arch = sys.argv[4] if len(sys.argv) > 4 else "x64"
    profiles = {"transpose": PROFILES, "tree": TREE_PROFILES, "partial": PARTIAL_PROFILES,
                "partial-boundary": PARTIAL_PROFILES, "partial-four": PARTIAL_PROFILES,
                "three": THREE_PROFILES, "parents": PARENT_PROFILES, "remainder": REMAINDER_PROFILES,
                "remainder-default": REMAINDER_DEFAULT_PROFILES}[mode]
    out = OUT if mode == "transpose" else Path(f"build/blake-{mode}") / f"{arch}-{engine}"
    archive = subprocess.check_output(["git", "-C", checkout, "archive", REVISION, "assembly/blake3"])
    entry = Path("corpora/blake3/entry.ts").read_bytes()
    native_entry = entry.replace(b'  if (USE_SWAR) hashSWAR(input, length, output);\n  else ', b'  ')
    assert native_entry != entry
    env = {key: value for key, value in os.environ.items() if not key.startswith("AS_SIMD_")}
    for profile in profiles:
        path = out / profile
        upstream = path / "upstream"
        upstream.mkdir(parents=True, exist_ok=True)
        subprocess.run(["tar", "-xf", "-", "-C", upstream, "--strip-components", "2"], input=archive, check=True)
        scalar = profile == "upstream-swar"
        transformed = profile in ("target-control", "auto-batch", "auto-tree", "auto-partial", "auto-three", "hand-three",
                                  "parent-pair", "parent-columns", "remainder-scalar", "remainder-mixed",
                                  "remainder-auto")
        (path / "entry.ts").write_bytes(entry if scalar else native_entry)
        if profile in ("direct-shuffle", "load-lanes"):
            chunks = upstream / "compress_simd.ts"
            chunks.write_text(transpose(chunks.read_text(), profile))
        if profile in ("exact-batch", "hand-tree", "hand-partial", "hand-three"):
            hasher = upstream / "hasher_simd.ts"
            code = hasher.read_text()
            key = "  vInit();\n  vUpdate(inPtr, inLen);"
            hook = "  vInit();\n  if (exactBatch(inPtr, inLen, outPtr)) return;\n  vUpdate(inPtr, inLen);"
            assert code.count(key) == 1
            helper = Path("corpora/blake3/columns/exact-batch.ts").read_text()
            if profile in ("hand-tree", "hand-partial"):
                hook = hook.replace("  vUpdate", "  if (wholeBatchTree(inPtr, inLen, outPtr)) return;\n  vUpdate")
                helper += "\n" + Path("corpora/blake3/columns/tree-hand.ts").read_text()
            if profile == "hand-partial":
                hook = hook.replace("  vUpdate", "  if (partialBatchTree(inPtr, inLen, outPtr)) return;\n  vUpdate")
                helper += "\n" + Path("corpora/blake3/columns/tail-hand.ts").read_text()
                helper += "\n" + Path("corpora/blake3/columns/partial-hand.ts").read_text()
            if profile == "hand-three":
                hook = "  vInit();\n  if (threeChunkTail(inPtr, inLen, outPtr)) return;\n  vUpdate(inPtr, inLen);"
                helper = Path("corpora/blake3/columns/tail-hand.ts").read_text()
                helper += "\n" + Path("corpora/blake3/columns/three-hand.ts").read_text()
            hasher.write_text(code.replace(key, hook) + "\n" + helper)
        if profile == "hand-remainder":
            hasher = upstream / "hasher_simd.ts"
            code = hasher.read_text()
            key = "  vInit();\n  vUpdate(inPtr, inLen);"
            hook = "  vInit();\n  if (handShortRemainder(inPtr, inLen, outPtr)) return;\n  vUpdate(inPtr, inLen);"
            assert code.count(key) == 1
            hasher.write_text(code.replace(key, hook) + "\n" +
                              Path("corpora/blake3/columns/remainder-hand.ts").read_text())
        selected = env.copy()
        args = ["node_modules/.bin/asc", str(path / "entry.ts"), "--config", "none",
                "--enable", "bulk-memory", "--disable" if scalar else "--enable", "simd",
                "-O3", "-o", str(out / (profile + ".wasm"))]
        if scalar:
            args += ["--use", "USE_SWAR=1"]
        if transformed and (mode == "parents" or mode.startswith("remainder")):
            args += ["--transform", "./transform"]
            selected.update(AS_SIMD_TARGET=arch, AS_SIMD_ENGINE=engine)
            if mode == "parents":
                selected.update(AS_SIMD_BLAKE_PARENTS=profile.removeprefix("parent-"), AS_SIMD_BLAKE_REMAINDER="0")
            elif profile == "target-control":
                selected["AS_SIMD_BLAKE_REMAINDER"] = "0"
            elif profile in ("remainder-scalar", "remainder-mixed"):
                selected["AS_SIMD_BLAKE_REMAINDER"] = profile.removeprefix("remainder-")
            elif profile == "remainder-auto" and engine == "v8":
                selected["AS_SIMD_BLAKE_REMAINDER"] = "full-mixed"
        elif transformed:
            args += ["--transform", "./transform"]
            if profile == "auto-partial":
                batch = ("partial-four-short" if engine == "jsc" else mode) if mode == "partial-four" else "partial"
            elif mode == "three":
                if profile == "hand-three":
                    batch = "0"
                elif engine == "jsc":
                    batch = "three" if profile == "auto-three" else "0"
                elif arch == "arm64":
                    batch = "partial-three-four" if profile == "auto-three" else "partial-four"
                else:
                    batch = "partial-three" if profile == "auto-three" else "partial"
            elif profile == "auto-tree" or mode == "partial":
                batch = "tree"
            else:
                batch = "1" if mode == "tree" or profile == "auto-batch" else "0"
            selected.update(AS_SIMD_TARGET=arch, AS_SIMD_ENGINE=engine, AS_SIMD_BLAKE_COLUMNS="0",
                            AS_SIMD_BLAKE_BATCH=batch)
            if mode == "three":
                del selected["AS_SIMD_BLAKE_COLUMNS"]
        subprocess.run(args, check=True, env=selected)
        selected_default = profile == "auto-partial" and engine in ("v8", "wago") and (
            arch == "x64" and mode in ("partial", "partial-boundary") or
            arch == "arm64" and mode == "partial-four" and engine == "wago")
        selected_default |= profile == "auto-three" and arch == "arm64" and engine == "v8"
        if selected_default:
            default = out / "default.wasm"
            args[args.index("-o") + 1] = str(default)
            del selected["AS_SIMD_BLAKE_BATCH"]
            selected["AS_SIMD_BLAKE_REMAINDER"] = "0"
            subprocess.run(args, check=True, env=selected)
            assert default.read_bytes() == (out / (profile + ".wasm")).read_bytes()
    if mode == "parents" or mode.startswith("remainder"):
        assert len({(out / (name + ".wasm")).read_bytes() for name in profiles[2:]}) == len(profiles) - 2
        subprocess.run(["node", "corpora/blake3/run.mjs", out, "check", "batch-" + mode], check=True)
        for candidate in profiles[3:]:
            if candidate == "hand-remainder":
                continue
            subprocess.run(["node", "corpora/blake3/columns/check-batch.mjs", out, candidate,
                            "partial-three-four" if engine == "v8" else "partial-four", engine], check=True)
        subprocess.run(["node", "corpora/blake3/scalar-batches/check-reference.mjs", out, checkout,
                        *profiles[2:]], check=True)
        return
    auto = {"transpose": "auto-batch", "tree": "auto-tree", "partial": "auto-partial",
            "partial-boundary": "auto-partial", "partial-four": "auto-partial", "three": "auto-three"}[mode]
    assert (out / (auto + ".wasm")).read_bytes() != (out / "target-control.wasm").read_bytes()
    suite = "batch-partial-boundary" if mode == "partial-four" else mode if mode == "transpose" else "batch-" + mode
    subprocess.run(["node", "corpora/blake3/run.mjs", out, "check", suite], check=True)
    subprocess.run(["node", "corpora/blake3/columns/check-batch.mjs", out, auto,
                    batch if auto in ("auto-partial", "auto-three") else mode],
                   check=True)


if __name__ == "__main__":
    main()
