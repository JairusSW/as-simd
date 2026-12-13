#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
root=build/flac-pack12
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
node --input-type=module - "$root/pcm.bin" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { samples } from "./corpora/flac/input.mjs";
writeFileSync(process.argv[2], samples(readFileSync("corpora/flac/tone.wav"), 32768, 4));
JS
for engine in v8 jsc wago; do
  out="$root/$arch/$engine"
  mkdir -p "$out"
  for profile in plain control hand auto; do
    source=corpora/flac
    packing=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) source=$hand ;;
      auto) packing=1 ;;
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
  for profile in auto hand plain; do
    node corpora/flac/run.mjs "$out/direct-control.wasm" "$out/direct-$profile.wasm" corpora/flac/tone.wav --ffmpeg
  done
  if [ "$arch" = arm64 ]; then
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
  if [ "$profile" = auto ]; then packing=1; fi
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_PACKED_SAMPLES="$packing" \
    node_modules/.bin/asc corpora/flac/pack12-live.ts --config none --enable simd -O3 \
      --transform ./transform -o "$root/live-$profile.wasm"
done
wasm-tools print "$root/live-auto.wasm" > "$root/live-auto.wat"
rg -q 'v128.store64_lane' "$root/live-auto.wat"
node corpora/flac/check-pack12.mjs "$root/live-control.wasm" "$root/live-auto.wasm"
