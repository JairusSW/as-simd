#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
root=build/flac-pack-crc
asc=node_modules/.bin/asc
mkdir -p "$root/hand"
cp corpora/flac/pack-frame.ts corpora/flac/crc-striped.ts "$root/hand/"
{
  echo 'import { stripedChecksum } from "./crc-striped";'
  sed 's/bswap<u16>(frameChecksum(frame, end))/bswap<u16>(stripedChecksum(frame, end))/' corpora/flac/encode.ts
} > "$root/hand/encode.ts"
node --input-type=module - "$root" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { samples } from "./corpora/flac/input.mjs";
const wav = readFileSync("corpora/flac/tone.wav");
for (const bits of [12, 16]) writeFileSync(process.argv[2] + "/pcm-" + bits + ".bin", samples(wav, 32768, 16 - bits));
JS
for engine in v8 jsc wago; do
  out="$root/$arch/$engine"
  mkdir -p "$out"
  for profile in plain control hand auto words-control words; do
    source=corpora/flac
    feature=--enable
    lazy=0
    fold=1
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) source="$root/hand"; fold=0; set -- "$@" --use GP=0 ;;
      auto) lazy=1 ;;
      words-control|words)
        feature=--disable
        if [ "$profile" = words ]; then lazy=1; fi
        ;;
    esac
    for entry in encode pack-frame; do
      prefix=
      if [ "$entry" = encode ]; then prefix=direct-; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_CRC_FOLD="$fold" AS_SIMD_CRC_STRIPES=1 AS_SIMD_CRC_LAZY="$lazy" \
        "$asc" "$source/$entry.ts" --config none "$feature" simd --exportRuntime --use HAND=0 -O3 \
        "$@" -o "$out/$prefix$profile.wasm"
    done
  done
  for profile in auto hand words-control words; do
    node corpora/flac/run.mjs "$out/direct-plain.wasm" "$out/direct-$profile.wasm" corpora/flac/tone.wav --ffmpeg
  done
  for pair in control:auto words-control:words; do
    before=${pair%:*}
    after=${pair#*:}
    if cmp -s "$out/$before.wasm" "$out/$after.wasm"; then echo "CRC schedule did not change $engine/$after" >&2; exit 1; fi
  done
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_CRC_FOLD AS_SIMD_CRC_STRIPES AS_SIMD_CRC_LAZY
      for profile in auto words; do
        feature=--enable
        if [ "$profile" = words ]; then feature=--disable; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" corpora/flac/pack-frame.ts --config none "$feature" simd --exportRuntime --use HAND=0 -O3 \
          --transform ./transform -o "$out/default-$profile.wasm"
        cmp "$out/$profile.wasm" "$out/default-$profile.wasm"
      done
    )
  fi
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/words.wasm"
done
for feature in simd words; do
  flag=--enable
  if [ "$feature" = words ]; then flag=--disable; fi
  out="$root/recurrence-$feature"
  mkdir -p "$out"
  "$asc" corpora/flac/recurrence.ts --config none "$flag" simd -O3 -o "$out/recurrence-plain.wasm"
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_CRC_FOLD=1 AS_SIMD_CRC_STRIPES=1 AS_SIMD_CRC_LAZY=1 \
    "$asc" corpora/flac/recurrence.ts --config none "$flag" simd -O3 --transform ./transform \
    -o "$out/recurrence-auto.wasm" -t "$out/recurrence-auto.wat"
  node corpora/flac/check-rule.mjs auto "$out"
done
