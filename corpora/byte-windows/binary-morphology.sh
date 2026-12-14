#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
root=build/binary-morphology
input="$root/input.bin"
asc=node_modules/.bin/asc

if [ "$action" = build ]; then
  for engine in v8 jsc wago; do
    dir="$root/$arch-$engine"
    mkdir -p "$dir"
    for profile in native hand control one two four shared-control shared-two; do
      source=binary-morphology
      simd=--disable
      width=0
      set -- --transform ./transform
      case "$profile" in
        native) simd=--enable; set -- ;;
        hand) simd=--enable; source=binary-morphology-hand; set -- ;;
        one) width=1 ;;
        two) width=2 ;;
        four) width=4 ;;
        shared-control|shared-two)
          set -- "$@" --enable threads --sharedMemory --maximumMemory 64
          if [ "$profile" = shared-two ]; then width=2; fi
          ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BINARY_MORPHOLOGY="$width" \
        "$asc" "corpora/byte-windows/$source.ts" --config none "$simd" simd -O3 \
        --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      case "$profile" in
        native|hand) ;;
        *) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
      esac
      case "$profile" in
        one|two|four)
          helpers=$(rg -o 'BinaryMorphology[0-9]+' "$dir/$profile.wat" | sort -u | wc -l | tr -d ' ')
          test "$helpers" = 2
          ;;
      esac
    done
    cmp "$dir/shared-control.wasm" "$dir/shared-two.wasm"
    node corpora/byte-windows/check-native.mjs "$dir/native.wasm" "$dir/hand.wasm" "$dir/control.wasm" \
      "$dir/one.wasm" "$dir/two.wasm" "$dir/four.wasm"
  done
  node --input-type=module - "$input" <<'JS'
import { writeFileSync } from "node:fs";
const image = new Uint8Array(1048576);
let state = 0x85cab27b;
for (let i = 0; i < image.length; ++i) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  const background = ((i >> 5) + (i >> 11) * 17) & 255;
  image[i] = Math.min(255, Math.max(0, background + (state & 31) - 15));
}
writeFileSync(process.argv[2], image);
JS
  exit
fi

if [ "$action" = verify-default ]; then
  test "$arch" = arm64
  for engine in v8 jsc wago; do
    dir="$root/$arch-$engine"
    reference=four
    if [ "$engine" = wago ]; then reference=two; fi
    env -u AS_SIMD_WORD_BINARY_MORPHOLOGY AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" corpora/byte-windows/binary-morphology.ts --config none --disable simd -O3 \
      --exportRuntime --transform ./transform -o "$dir/default.wasm"
    cmp "$dir/$reference.wasm" "$dir/default.wasm"
  done
  exit
fi

runner=$3
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
if [ "$action" = check ]; then
  AS_SIMD_WINDOW_SUITE=binary-morphology AS_SIMD_WINDOW_BYTES=1048576 \
    "$runner" "$root/$arch-wago" "$input" check "$revision" native hand control one two four
  exit
fi
test "$action" = measure
out="$root/results"
mkdir -p "$out"
for size in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=bun; fi
      dir="$root/$arch-$engine"
      for mode in one two four; do
        for base in control native hand; do
          if [ "$order" = forward ]; then set -- "$base" "$mode"; else set -- "$mode" "$base"; fi
          "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
            > "$out/$arch-$engine-$base-to-$mode-$order-$size.jsonl"
        done
      done
    done
    AS_SIMD_WINDOW_SUITE=binary-morphology AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES=4194304 \
      "$runner" "$root/$arch-wago" "$input" "$order" "$revision" native control hand one two four \
      > "$out/$arch-wago-$order-$size.jsonl"
  done
done
