#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
suite=${2:-pack12}
case "$suite" in
  pack12) root=build/flac-pack12; profiles="plain control hand auto"; control=0; auto=1 ;;
  even) root=build/flac-pack-even; profiles="plain control auto"; control=1; auto=even ;;
  all) root=build/flac-pack-all; profiles="control auto mixed words"; control=even; auto=all ;;
  words) root=build/flac-pack-words; profiles="simd control auto"; control=0; auto=words ;;
  reduce) root=build/flac-word-reduce; profiles="simd control auto crc"; control=words; auto=words ;;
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
else for (const bits of suite === "words" || suite === "all" ? [8, 9, 10, 11, 12, 13, 14, 15] :
  suite === "reduce" ? [8, 12, 15] : [8, 10, 12, 14]) {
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
    feature=--enable
    reduction=0
    crc=${AS_SIMD_CRC_FOLD-}
    if [ "$suite" = words ] || [ "$suite" = reduce ]; then
      if [ "$profile" != simd ]; then feature=--disable; crc=0; fi
    fi
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      simd) packing=even ;;
      hand) source=$hand ;;
      control) packing=$control ;;
      auto) packing=$auto ;;
      crc) packing=$auto; crc=1 ;;
      mixed) packing=all-gp ;;
      words) feature=--disable; packing=words; reduction=1; crc=1 ;;
    esac
    if [ "$suite" = reduce ] && { [ "$profile" = auto ] || [ "$profile" = crc ]; }; then reduction=1; fi
    for entry in encode pack-frame; do
      prefix=
      if [ "$entry" = encode ]; then prefix=direct-; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PACKED_SAMPLES="$packing" \
        AS_SIMD_WORD_REDUCTION_LOADS="$reduction" AS_SIMD_CRC_FOLD="$crc" \
        node_modules/.bin/asc "$source/$entry.ts" --config none "$feature" simd --exportRuntime \
          --use HAND=0 -O3 "$@" -o "$out/$prefix$profile.wasm"
    done
  done
  wasm-tools print "$out/auto.wasm" > "$out/auto.wat"
  if [ "$suite" = words ] || [ "$suite" = reduce ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
    rg -q 'as-simd-pack-words|i64.store' "$out/auto.wat"
    if cmp -s "$out/control.wasm" "$out/auto.wasm"; then exit 1; fi
  else
    rg -q 'v128.store64_lane' "$out/auto.wat"
    rg -q 'v128.store32_lane' "$out/auto.wat"
  fi
  for profile in $profiles; do
    if [ "$profile" = control ]; then continue; fi
    node corpora/flac/run.mjs "$out/direct-control.wasm" "$out/direct-$profile.wasm" corpora/flac/tone.wav --ffmpeg
  done
  if [ "$arch" = arm64 ] && [ "$suite" != pack12 ]; then
    (
      unset AS_SIMD_PACKED_SAMPLES AS_SIMD_WORD_REDUCTION_LOADS AS_SIMD_CRC_FOLD
      feature=--enable
      selected=auto
      if [ "$suite" = words ]; then
        feature=--disable
        export AS_SIMD_WORD_REDUCTION_LOADS=0 AS_SIMD_CRC_FOLD=0
      elif [ "$suite" = reduce ]; then
        feature=--disable
        selected=crc
      elif [ "$suite" = even ]; then
        export AS_SIMD_PACKED_SAMPLES=even
      elif [ "$engine" != wago ]; then
        selected=mixed
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/flac/pack-frame.ts --config none "$feature" simd --exportRuntime \
          --use HAND=0 -O3 --transform ./transform -o "$out/default.wasm"
      cmp "$out/default.wasm" "$out/$selected.wasm"
    )
  fi
done
if [ "$suite" = reduce ]; then
  for profile in plain control auto; do
    fold=0
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd ;;
      auto) fold=1 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_REDUCTION_LOADS="$fold" \
      node_modules/.bin/asc corpora/horizontal-sum/word-fold-load.ts --config none --runtime stub -O3 \
        "$@" -o "$root/fold-$profile.wasm"
  done
  node corpora/horizontal-sum/check-word-fold-load.mjs "$root/fold-plain.wasm" "$root/fold-control.wasm" "$root/fold-auto.wasm"
  if cmp -s "$root/fold-control.wasm" "$root/fold-auto.wasm"; then exit 1; fi
  node_modules/.bin/asc corpora/flac/recurrence.ts --config none --disable simd -O3 -o "$root/recurrence-plain.wasm"
  for engine in v8 jsc wago; do
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/flac/recurrence.ts \
      --config none --disable simd -O3 --transform ./transform \
      -o "$root/recurrence-$engine.wasm" -t "$root/recurrence-$engine.wat"
    node corpora/flac/check-rule.mjs "$engine" "$root"
  done
  exit 0
fi
live="control auto"
if [ "$suite" = all ]; then live="$live mixed"; fi
for profile in $live; do
  packing=0
  feature=--enable
  if [ "$suite" = words ]; then feature=--disable; fi
  if [ "$profile" = auto ]; then packing=$auto; fi
  if [ "$profile" = mixed ]; then packing=all-gp; fi
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_PACKED_SAMPLES="$packing" \
    node_modules/.bin/asc corpora/flac/pack12-live.ts --config none "$feature" simd -O3 \
      --transform ./transform -o "$root/live-$profile.wasm"
done
wasm-tools print "$root/live-auto.wasm" > "$root/live-auto.wat"
if [ "$suite" = words ]; then
  rg -q 'i64.store' "$root/live-auto.wat"
else
  rg -q 'v128.store64_lane' "$root/live-auto.wat"
fi
node corpora/flac/check-pack12.mjs "$root/live-control.wasm" "$root/live-auto.wasm"
if [ "$suite" = all ]; then
  node corpora/flac/check-pack12.mjs "$root/live-control.wasm" "$root/live-mixed.wasm"
fi
