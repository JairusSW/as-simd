#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
experiment=${AS_SIMD_FLAC_CRC_EXPERIMENT:-lazy}
case "$experiment" in
  lazy)
    root=build/flac-pack-crc
    profiles="plain control hand auto words-control words"
    checked="auto hand words-control words"
    baseline=plain
    ;;
  mixed)
    root=build/flac-pack-crc-mixed
    profiles="control gp extract words"
    checked="gp extract words"
    baseline=control
    ;;
  copy)
    root=build/flac-pack-crc-copy
    profiles="control hand auto"
    checked="hand auto"
    baseline=control
    ;;
  copy-schedule)
    root=build/flac-pack-crc-copy-schedule
    profiles="control simd words late"
    checked="simd words late"
    baseline=control
    ;;
  copy-split)
    root=build/flac-pack-crc-copy-split
    profiles="control words split"
    checked="words split"
    baseline=control
    ;;
  copy-entry)
    root=build/flac-pack-crc-copy-entry
    profiles="control words split entry"
    checked="words split entry"
    baseline=control
    ;;
  *) exit 2 ;;
esac
asc=node_modules/.bin/asc
mkdir -p "$root"
if [ "$experiment" = lazy ]; then
  mkdir -p "$root/hand"
  cp corpora/flac/pack-frame.ts corpora/flac/crc-striped.ts "$root/hand/"
  {
    echo 'import { stripedChecksum } from "./crc-striped";'
    sed 's/bswap<u16>(frameChecksum(frame, end))/bswap<u16>(stripedChecksum(frame, end))/' corpora/flac/encode.ts
  } > "$root/hand/encode.ts"
elif [ "${experiment#copy}" != "$experiment" ]; then
  mkdir -p "$root/hand"
  cp corpora/flac/pack-frame.ts "$root/hand/"
  cp assembly/v128/crc-copy.ts "$root/hand/crc-copy-hand.ts"
  node corpora/flac/prepare-copy-crc.mjs "$root/hand"
fi
node --input-type=module - "$root" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { samples } from "./corpora/flac/input.mjs";
const wav = readFileSync("corpora/flac/tone.wav");
for (const bits of [12, 16]) writeFileSync(process.argv[2] + "/pcm-" + bits + ".bin", samples(wav, 32768, 16 - bits));
JS
for engine in ${AS_SIMD_FLAC_ENGINES:-v8 jsc wago}; do
  out="$root/$arch/$engine"
  mkdir -p "$out"
  for profile in $profiles; do
    source=corpora/flac
    feature=--enable
    lazy=0
    fold=1
    mixed=0
    fused=0
    if [ "$experiment" != lazy ]; then lazy=1; fi
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand)
        source="$root/hand"
        if [ "$experiment" = lazy ]; then fold=0; set -- "$@" --use GP=0; fi
        ;;
      auto)
        lazy=1
        if [ "$experiment" = copy ]; then fused=1; fi
        ;;
      gp|extract) mixed=$profile ;;
      simd) fused=1 ;;
      late|split|entry) fused=$profile ;;
      words-control|words)
        if [ "$experiment" = copy-schedule ] || [ "$experiment" = copy-split ] || [ "$experiment" = copy-entry ]; then
          fused=words
        else
          feature=--disable
          if [ "$profile" = words ]; then lazy=1; fi
        fi
        ;;
    esac
    for entry in encode pack-frame; do
      prefix=
      if [ "$entry" = encode ]; then prefix=direct-; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_CRC_FOLD="$fold" AS_SIMD_CRC_STRIPES=1 \
        AS_SIMD_CRC_LAZY="$lazy" AS_SIMD_CRC_MIXED="$mixed" AS_SIMD_FLAC_COPY_CRC="$fused" \
        "$asc" "$source/$entry.ts" --config none "$feature" simd --exportRuntime --use HAND=0 -O3 \
        "$@" -o "$out/$prefix$profile.wasm"
    done
  done
  for profile in $checked; do
    node corpora/flac/run.mjs "$out/direct-$baseline.wasm" "$out/direct-$profile.wasm" corpora/flac/tone.wav --ffmpeg
  done
  pairs="control:auto words-control:words"
  if [ "$experiment" = mixed ]; then pairs="control:gp control:extract gp:extract"; fi
  if [ "$experiment" = copy ]; then pairs="control:hand"; fi
  if [ "$experiment" = copy-schedule ]; then pairs="control:simd simd:words simd:late"; fi
  if [ "$experiment" = copy-split ]; then pairs="control:words words:split"; fi
  if [ "$experiment" = copy-entry ]; then pairs="control:words words:split split:entry"; fi
  for pair in $pairs; do
    before=${pair%:*}
    after=${pair#*:}
    if cmp -s "$out/$before.wasm" "$out/$after.wasm"; then echo "CRC schedule did not change $engine/$after" >&2; exit 1; fi
  done
  if [ "$arch" = arm64 ] && [ "${experiment#copy}" = "$experiment" ]; then
    (
      unset AS_SIMD_CRC_FOLD AS_SIMD_CRC_STRIPES AS_SIMD_CRC_LAZY AS_SIMD_CRC_MIXED
      for profile in auto words; do
        feature=--enable
        if [ "$profile" = words ]; then feature=--disable; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" corpora/flac/pack-frame.ts --config none "$feature" simd --exportRuntime --use HAND=0 -O3 \
          --transform ./transform -o "$out/default-$profile.wasm"
        reference=$profile
        if [ "$experiment/$profile" = mixed/auto ]; then reference=control; fi
        cmp "$out/$reference.wasm" "$out/default-$profile.wasm"
      done
    )
  fi
  if [ "$experiment" = copy ]; then
    for mode in 0 1; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_CRC_LAZY=1 AS_SIMD_CRC_MIXED=0 AS_SIMD_FLAC_COPY_CRC="$mode" \
        "$asc" "$root/hand/encode-control.ts" --config none --enable simd --exportRuntime --use HAND=0 \
        -O3 --transform ./transform -o "$out/test-$mode.wasm"
    done
    node corpora/flac/check-copy-crc.mjs "$out/test-0.wasm" "$out/direct-hand.wasm"
    node corpora/flac/check-copy-crc.mjs "$out/test-0.wasm" "$out/test-1.wasm"
    if cmp -s "$out/test-0.wasm" "$out/test-1.wasm"; then echo "CRC fusion did not change $engine" >&2; exit 1; fi
    cmp "$out/hand.wasm" "$out/auto.wasm"
    (
      unset AS_SIMD_FLAC_COPY_CRC AS_SIMD_CRC_LAZY AS_SIMD_CRC_MIXED AS_SIMD_CRC_FOLD AS_SIMD_CRC_STRIPES
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" corpora/flac/pack-frame.ts --config none --enable simd --exportRuntime --use HAND=0 \
        -O3 --transform ./transform -o "$out/default-auto.wasm"
    )
    if { [ "$arch" = arm64 ] || [ "$arch" = x64 ]; } && [ "$engine" != wago ]; then
      cmp "$out/hand.wasm" "$out/default-auto.wasm"
    else
      cmp "$out/control.wasm" "$out/default-auto.wasm"
    fi
  elif [ "${experiment#copy-}" != "$experiment" ]; then
    modes="words late"
    if [ "$experiment" = copy-split ]; then modes="words split"; fi
    if [ "$experiment" = copy-entry ]; then modes="words split entry"; fi
    for mode in 0 $modes; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_CRC_LAZY=1 AS_SIMD_CRC_MIXED=0 AS_SIMD_FLAC_COPY_CRC="$mode" \
        "$asc" "$root/hand/encode-control.ts" --config none --enable simd --exportRuntime --use HAND=0 \
        -O3 --transform ./transform -o "$out/test-$mode.wasm" -t "$out/test-$mode.wat"
    done
    for mode in $modes; do
      node corpora/flac/check-copy-crc.mjs "$out/test-0.wasm" "$out/test-$mode.wasm"
    done
    if [ "$experiment" = copy-split ] || [ "$experiment" = copy-entry ]; then
      rg -q 'call .*ordinaryFlacEncode' "$out/test-split.wat"
      rg -q 'call .*fusedFlacEncode' "$out/test-split.wat"
    fi
    if [ "$experiment" = copy-entry ]; then
      rg -q 'call .*fusedFlacEncode' "$out/test-entry.wat"
    fi
  else
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/words.wasm"
  fi
done
if [ "$experiment" = copy ]; then
  # A different checksum polynomial must keep the ordinary two-pass encoder.
  sed 's/0x8005/0x1021/' corpora/flac/encode.ts > "$root/near-miss.ts"
  for mode in 0 1; do
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_FLAC_COPY_CRC="$mode" \
      "$asc" "$root/near-miss.ts" --config none --enable simd --use HAND=0 -O3 \
      --transform ./transform -o "$root/near-miss-$mode.wasm"
  done
  cmp "$root/near-miss-0.wasm" "$root/near-miss-1.wasm"
  exit 0
fi
if [ "${experiment#copy}" != "$experiment" ]; then exit 0; fi
recurrences="simd words"
if [ "$experiment" = mixed ]; then recurrences="gp extract"; fi
for feature in $recurrences; do
  flag=--enable
  if [ "$feature" = words ]; then flag=--disable; fi
  mixed=0
  case "$feature" in gp|extract) mixed=$feature ;; esac
  out="$root/recurrence-$feature"
  mkdir -p "$out"
  "$asc" corpora/flac/recurrence.ts --config none "$flag" simd -O3 -o "$out/recurrence-plain.wasm"
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_CRC_FOLD=1 AS_SIMD_CRC_STRIPES=1 \
    AS_SIMD_CRC_LAZY=1 AS_SIMD_CRC_MIXED="$mixed" \
    "$asc" corpora/flac/recurrence.ts --config none "$flag" simd -O3 --transform ./transform \
    -o "$out/recurrence-auto.wasm" -t "$out/recurrence-auto.wat"
  node corpora/flac/check-rule.mjs auto "$out"
done
