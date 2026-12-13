#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
suite=${2:-pack12}
case "$suite" in
  pack12) root=build/flac-pack12; profiles="plain control hand auto"; control=0; auto=1 ;;
  even) root=build/flac-pack-even; profiles="plain control auto"; control=1; auto=even ;;
  *) exit 2 ;;
esac
mkdir -p "$root"
if [ "$suite" = pack12 ]; then
hand="$root/hand"
mkdir -p "$hand"
cp corpora/flac/pack-frame.ts corpora/flac/pack12-hand.ts "$hand/"
python3 - "$hand/encode.ts" <<'PY'
from pathlib import Path
import sys
code = Path("corpora/flac/encode.ts").read_text()
start = "  for (let i: u32 = 0; i < n; i++) {\n    acc = "
hand = """  let i: u32 = 0;
  if (wasted == 4 && n >= 16) {
    i = n & ~7;
    acc = pack12Hand(p, out, i, acc);
    out += (i >> 3) * 12;
  }
  for (; i < n; i++) {
    acc = """
assert code.count(start) == 1
Path(sys.argv[1]).write_text('import { pack12Hand } from "./pack12-hand";\n' + code.replace(start, hand))
PY
fi
node --input-type=module - "$root" "$suite" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { samples } from "./corpora/flac/input.mjs";
const [root, suite] = process.argv.slice(2);
const wav = readFileSync("corpora/flac/tone.wav");
if (suite === "pack12") writeFileSync(root + "/pcm.bin", samples(wav, 32768, 4));
else for (const bits of [8, 10, 12, 14]) {
  const pcm = samples(wav, 32768, 16 - bits);
  let least = 0;
  for (let i = 0; i < 4000; i += 2) least |= pcm.readUInt16LE(i);
  if ((least & -least) !== 1 << (16 - bits)) throw Error("Input width differed from fixture width");
  writeFileSync(root + "/pcm-" + bits + ".bin", pcm);
}
JS
for engine in v8 jsc wago; do
  out="$root/$arch/$engine"
  mkdir -p "$out"
  for profile in $profiles; do
    source=corpora/flac
    packing=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) source=$hand ;;
      control) packing=$control ;;
      auto) packing=$auto ;;
    esac
    for entry in encode pack-frame; do
      prefix=
      if [ "$entry" = encode ]; then prefix=direct-; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PACKED_SAMPLES="$packing" \
        node_modules/.bin/asc "$source/$entry.ts" --config none --enable simd --exportRuntime \
          --use HAND=0 -O3 "$@" -o "$out/$prefix$profile.wasm"
    done
  done
  wasm-tools print "$out/auto.wasm" > "$out/auto.wat"
  rg -q 'v128.store64_lane' "$out/auto.wat"
  rg -q 'v128.store32_lane' "$out/auto.wat"
  for profile in $profiles; do
    if [ "$profile" = control ]; then continue; fi
    node corpora/flac/run.mjs "$out/direct-control.wasm" "$out/direct-$profile.wasm" corpora/flac/tone.wav --ffmpeg
  done
  if [ "$arch" = arm64 ] && [ "$suite" = even ]; then
    (
      unset AS_SIMD_PACKED_SAMPLES
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/flac/pack-frame.ts --config none --enable simd --exportRuntime \
          --use HAND=0 -O3 --transform ./transform -o "$out/default.wasm"
      cmp "$out/default.wasm" "$out/auto.wasm"
    )
  fi
done
for profile in control auto; do
  packing=0
  if [ "$profile" = auto ]; then packing=$auto; fi
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_PACKED_SAMPLES="$packing" \
    node_modules/.bin/asc corpora/flac/pack12-live.ts --config none --enable simd -O3 \
      --transform ./transform -o "$root/live-$profile.wasm"
done
wasm-tools print "$root/live-auto.wasm" > "$root/live-auto.wat"
rg -q 'v128.store64_lane' "$root/live-auto.wat"
node corpora/flac/check-pack12.mjs "$root/live-control.wasm" "$root/live-auto.wasm"
