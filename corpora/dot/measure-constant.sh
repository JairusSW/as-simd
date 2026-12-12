#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
mkdir -p "$out"
suite=${AS_SIMD_CONSTANT_DOT_SUITE:-constant-byte-dots}
case "$suite" in
  constant-byte-dots) export JSC_useWasmRelaxedSIMD=1; profiles="plain native direct hand auto" ;;
  signed-byte-dots) profiles="plain direct hand auto" ;;
  native-byte-differences) profiles="plain auto" ;;
  constant-byte-pairs) profiles="plain hand auto" ;;
  word-constant-byte-pairs) profiles="plain direct hand auto" ;;
  *) exit 2 ;;
esac
root=build/$suite/$arch
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      engine=v8
      if [ "$runtime" = bun ]; then engine=jsc; fi
      dir=$root/$engine
      engine_profiles=$profiles
      if [ "$suite" = word-constant-byte-pairs ] && [ "$arch-$engine" = arm64-jsc ]; then
        engine_profiles="$profiles private"
      fi
      for profile in $engine_profiles; do
        control=control
        if [ "$profile" = private ]; then control=auto; fi
        set -- "$dir/dot-$control.wasm" "$dir/dot-$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 16777216 \
          > "$out/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
      > "$out/$arch-$suite-wago-$order-$size.jsonl"
  done
done
