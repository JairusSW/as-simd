"""Build the pinned BLAKE3 hash with both two-chunk SIMD layouts."""

import os
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
from build import REVISION, ROOT, vector_compress

PROFILES = (
    "plain-simd", "upstream-swar", "target-control", "hand-pair",
    "pair-exact", "pair-packed", "auto-pair",
)
TAIL_PROFILES = ("plain-simd", "upstream-swar", "target-control", "hand-pair", "tail-prefix", "tail-suffix")
HERE = Path(__file__).resolve().parent


def prepare_handwritten(upstream, tail):
    compress = upstream / "compress.ts"
    compress.write_text(vector_compress(compress.read_text(), "tail-columns") +
                        (HERE / "rotations.ts").read_text())
    chunks = upstream / "compress_simd.ts"
    text = chunks.read_text()
    start = text.index("export function compress2Chunks(")
    body = text.index("): void {", start) + len("): void {")
    probe = "\n  if (compressTwoByColumns(chunkDataPtr, keyPtr, baseCounter, modeFlags, outCvs)) return;"
    chunks.write_text(text[:body] + probe + text[body:] + "\n" +
                      (HERE / "two-chunks.ts").read_text())
    hasher = upstream / "hasher_simd.ts"
    text = hasher.read_text()
    hook = "  vInit();\n  vUpdate(inPtr, inLen);"
    assert text.count(hook) == 1
    helpers = ["exact-batch.ts"]
    extra = ""
    if tail:
        helpers.extend(("tail-hand.ts", "pair-tail-hand.ts"))
        extra = "  if (handPairTail(inPtr, inLen, outPtr)) return;\n"
    text = text.replace(hook, "  vInit();\n" + extra +
                        "  if (inLen == 2 * CHUNK_LEN && exactBatch(inPtr, inLen, outPtr)) return;\n"
                        "  vUpdate(inPtr, inLen);")
    hasher.write_text(text + "\n" + "\n".join((HERE / name).read_text() for name in helpers))


def main():
    os.chdir(ROOT)
    checkout, arch, *mode = sys.argv[1:]
    assert mode in ([], ["tail"])
    tail = bool(mode)
    assert arch in ("arm64", "x64")
    archive = subprocess.check_output(["git", "-C", checkout, "archive", REVISION, "assembly/blake3"])
    entry = Path("corpora/blake3/entry.ts").read_bytes()
    native_entry = entry.replace(b"  if (USE_SWAR) hashSWAR(input, length, output);\n  else ", b"  ")
    assert native_entry != entry
    env = {k: v for k, v in os.environ.items() if not k.startswith("AS_SIMD_")}
    for engine in ("v8", "jsc", "wago"):
        root = "blake-pair-tail" if tail else "blake-paired"
        out = Path(f"build/{root}/{arch}-{engine}")
        for name in TAIL_PROFILES if tail else PROFILES:
            upstream = out / name / "upstream"
            upstream.mkdir(parents=True, exist_ok=True)
            subprocess.run(["tar", "-xf", "-", "-C", upstream, "--strip-components", "2"],
                           input=archive, check=True)
            source = upstream.parent / "entry.ts"
            source.write_bytes(entry if name == "upstream-swar" else native_entry)
            if name == "hand-pair":
                prepare_handwritten(upstream, tail)
            args = ["node_modules/.bin/asc", str(source), "--config", "none", "-O3",
                    "--enable", "bulk-memory", "-o", str(out / (name + ".wasm"))]
            if name == "upstream-swar":
                args += ["--disable", "simd", "--use", "USE_SWAR=1"]
            else:
                args += ["--enable", "simd"]
            selected = env.copy()
            if name in ("target-control", "pair-exact", "pair-packed", "auto-pair", "tail-prefix", "tail-suffix"):
                args += ["--transform", "./transform"]
                selected.update(AS_SIMD_TARGET=arch, AS_SIMD_ENGINE=engine)
                if tail:
                    selected["AS_SIMD_BLAKE_PAIR_TAIL"] = name.removeprefix("tail-") if name.startswith("tail-") else "0"
                else:
                    selected.update(
                        AS_SIMD_BLAKE_PAIR_TAIL="0",
                        AS_SIMD_BLAKE_PAIR=str(int(name in ("pair-packed", "auto-pair"))),
                        AS_SIMD_BLAKE_PAIR_HASH=str(int(name in ("pair-exact", "auto-pair"))),
                    )
            subprocess.run(args, check=True, env=selected)
            if tail:
                if arch == "arm64" and name == ("tail-suffix" if engine == "jsc" else "target-control"):
                    default_args = args.copy()
                    default_args[default_args.index("-o") + 1] = str(out / "default.wasm")
                    del selected["AS_SIMD_BLAKE_PAIR_TAIL"]
                    subprocess.run(default_args, check=True, env=selected)
                    assert (out / "default.wasm").read_bytes() == (out / (name + ".wasm")).read_bytes()
                continue
            if arch == "arm64" and name == ("auto-pair" if engine == "jsc" else "target-control"):
                default = out / "default.wasm"
                default_args = args.copy()
                default_args[default_args.index("-o") + 1] = str(default)
                defaults = {k: v for k, v in selected.items()
                            if k not in ("AS_SIMD_BLAKE_PAIR", "AS_SIMD_BLAKE_PAIR_HASH")}
                subprocess.run(default_args, check=True, env=defaults)
                assert default.read_bytes() == (out / (name + ".wasm")).read_bytes()
            if name in ("target-control", "auto-pair"):
                direct = source.with_name("direct.ts")
                direct.write_text('export { compress2Chunks } from "./upstream/compress_simd";\n')
                args[1] = str(direct)
                args[args.index("-o") + 1] = str(out / (name + "-direct.wasm"))
                subprocess.run(args, check=True, env=selected)
        changes = ("tail-prefix", "tail-suffix") if tail else ("auto-pair",)
        for candidate in changes:
            assert (out / (candidate + ".wasm")).read_bytes() != (out / "target-control.wasm").read_bytes()
            subprocess.run(["node", "corpora/blake3/columns/check-batch.mjs", out, candidate], check=True)
        suite = "batch-pair-tail" if tail else "batch-pair"
        subprocess.run(["node", "corpora/blake3/run.mjs", out, "check", suite], check=True)
        if tail:
            continue
        subprocess.run(["node", "corpora/blake3/columns/check-tail.mjs",
                        out / "target-control-direct.wasm", out / "auto-pair-direct.wasm"], check=True)


if __name__ == "__main__":
    main()
