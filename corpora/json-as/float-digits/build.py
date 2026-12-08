"""Compare float digit schedules in the installed formatter and Canada serializer."""

import hashlib
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "build/json-float-digits"
PREPARED = ROOT / "build/corpora/json-window"
PROFILES = ("plain", "current", "gp", "mixed", "packed32", "layout")

MIXED = """
  const hi = value / 100000000;
  const lo = value - hi * 100000000;
  const left = lo + NEG10K * ((lo * DIV10K_SIG) >> DIV10K_EXP);
  const right = hi + NEG10K * ((hi * DIV10K_SIG) >> DIV10K_EXP);
  const ascii = v128.or(
    i8x16.shuffle(toBcd4x4(i64x2(<i64>left, <i64>right)), v128.splat<i8>(0),
      15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
    i8x16.splat(0x30)
  );
  gDigHi = i64x2.extract_lane(ascii, 0);
  gDigLo = i64x2.extract_lane(ascii, 1);
"""

PACKED32 = """
  const hi = value / 100000000;
  const lo = value - hi * 100000000;
  const loHigh = <u32>lo / 10000;
  const hiHigh = <u32>hi / 10000;
  const chunks = i32x4(<i32>lo - <i32>loHigh * 10000, <i32>loHigh,
    <i32>hi - <i32>hiHigh * 10000, <i32>hiHigh);
  const ascii = v128.or(
    i8x16.shuffle(toBcd4x4(chunks), v128.splat<i8>(0),
      15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
    i8x16.splat(0x30)
  );
  gDigHi = i64x2.extract_lane(ascii, 0);
  gDigLo = i64x2.extract_lane(ascii, 1);
"""


LAYOUT = """
  // Longer fixed-point coordinates write both original fractional windows.
  // Two widen stores and the packed scalar tail reproduce their final bytes.
  if (HAS_SIMD && (decExp == 1 || decExp == 2) && n > decExp + 9 &&
      u64(buf) + (u64(decExp) + 18) * 2 <= (u64(memory.size()) << 16)) {
    const digits = i64x2(<i64>dHi, <i64>dLo);
    const dot = i8x16.splat(0x2e);
    const output = decExp == 1
      ? i8x16.shuffle(digits, dot, 0, 1, 16, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14)
      : i8x16.shuffle(digits, dot, 0, 1, 2, 16, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14);
    v128.store(buf, i16x8.extend_low_i8x16_u(output));
    v128.store(buf, i16x8.extend_high_i8x16_u(output), 16);
    const tail = <u32>(dLo >> 56) | (<u32>lastDigitChar << 16);
    store<u32>(buf, tail, 32);
    if (decExp == 1) store<u16>(buf, 0, 36);
    else store<u32>(buf, 0, 36);
    return buf + (endPos << 1);
  }
"""


def replace(source, profile):
    if profile == "layout":
        marker = "  let endPos = decExp >= 0 ? n + 1 : n;"
        assert source.count(marker) == 1
        return source.replace(marker, marker + "\n" + LAYOUT)
    old = "  if (HAS_SIMD) toDigits64Simd(value, false);\n  else toDigits64Swar(value, true);"
    assert source.count(old) == 1
    if profile == "gp":
        new = "  toDigits64Swar(value, true);"
    else:
        new = "  if (!HAS_SIMD) { toDigits64Swar(value, true); return; }\n"
        new += MIXED if profile == "mixed" else PACKED32
    return source.replace(old, new)


def main():
    os.chdir(ROOT)
    subprocess.run(["sh", "corpora/json-as/window-scan/prepare-models.sh"], check=True)
    deps = (PREPARED / "upstream/node_modules").resolve()
    xjb = deps / "xjb-as"
    original = (xjb / "assembly/xjb.ts").read_text()
    digest = hashlib.sha256(original.encode()).hexdigest()
    if digest != "53e55e3d9703a4fb4107bec1ac0b189d4356440213e37029eb1b1d45bc0c68a7":
        raise SystemExit(f"Unexpected xjb-as 1.0.0 source: {digest}")
    fixture = (PREPARED / "models/canada.ts").read_text()
    env = {key: value for key, value in os.environ.items() if not key.startswith("AS_SIMD_")}
    env.update(JSON_MODE="SIMD", JSON_STRICT="true", JSON_CACHE="0", AS_SIMD_TARGET="x64")
    selected = sys.argv[1:] or PROFILES
    if any(profile not in PROFILES for profile in selected):
        raise SystemExit("Unknown formatter profile")
    for profile in selected:
        stage = OUT / profile
        upstream = stage / "upstream"
        shutil.copytree(PREPARED / "upstream", upstream, ignore=shutil.ignore_patterns("node_modules", "__benches__"),
                        dirs_exist_ok=True)
        modules = upstream / "node_modules"
        modules.mkdir(exist_ok=True)
        for dep in deps.iterdir():
            if dep.name != "xjb-as" and not (modules / dep.name).is_symlink():
                (modules / dep.name).symlink_to(dep)
        shutil.copytree(xjb, modules / "xjb-as", dirs_exist_ok=True)
        path = modules / "xjb-as/assembly/xjb.ts"
        if profile not in ("plain", "current"):
            path.write_text(replace(original, profile))
        source = stage / "canada.ts"
        source.write_text(fixture.replace("../upstream/assembly/index", "./upstream/assembly/index"))
        extra = [] if profile == "plain" else ["--transform", "./transform"]
        subprocess.run(["node_modules/.bin/asc", source, "--config", "none", "--enable", "simd",
                        "--exportRuntime", "-O3", "--transform", upstream / "transform", *extra,
                        "-o", OUT / f"canada-{profile}.wasm"], check=True, env=env)
        direct = upstream / "dtoa-fixture.ts"
        direct.write_text('import { dtoa_buffered } from "./node_modules/xjb-as/assembly/dtoa";\n'
                          'export function format(dst: usize, value: f64): u32 { return dtoa_buffered(dst, value); }\n')
        subprocess.run(["node_modules/.bin/asc", direct, "--config", "none", "--enable", "simd",
                        "-O3", *extra, "-o", OUT / f"dtoa-{profile}.wasm"], check=True, env=env)
    if not sys.argv[1:]:
        subprocess.run(["node", "corpora/json-as/float-digits/check.mjs", OUT], check=True)


if __name__ == "__main__":
    main()
