#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

mode=${1:-build}
target=${2:-x64}
dir=build/corpora/word-profiles
case "$target" in
  x64|arm64) ;;
  *) echo "Expected x64 or arm64" >&2; exit 2;;
esac

if [ "$mode" = build ]; then
  export AS_SIMD_WORD_BYTE_COUNTS=0
  mkdir -p "$dir"
  asc=node_modules/.bin/asc
  source=corpora/applications/index.ts
  "$asc" "$source" --config none --enable simd -O3 --exportRuntime -o "$dir/cohort-native.wasm"
  for engine in v8 jsc; do
    base="$dir/cohort-$target-$engine"
    for profile in default arithmetic offset saturation; do
      arithmetic=1
      offsets=0
      saturation=0
      case "$profile" in
        default) arithmetic=0;;
        offset) offsets=1;;
        saturation) saturation=1;;
      esac
      AS_SIMD_TARGET=$target AS_SIMD_ENGINE=$engine AS_SIMD_WORD_ARITHMETIC=$arithmetic \
        AS_SIMD_WORD_BYTE_EXTREMA=0 AS_SIMD_WORD_BROADCAST_MULTIPLY=off \
        AS_SIMD_WORD_IMMEDIATE_OFFSETS=$offsets AS_SIMD_WORD_SATURATING_ADDS=$saturation \
        "$asc" "$source" --config none --disable simd -O3 --exportRuntime \
        --transform ./transform -o "$base-$profile.wasm"
    done
  done
  node corpora/check.mjs "$dir/cohort-native.wasm" "$dir"/cohort-"$target"-*.wasm
  exit
fi

if [ "$mode" != measure ] || [ "$#" -lt 4 ]; then
  echo "Usage: $0 build [x64|arm64] or measure ARCH HOST PAYLOAD [OUT_DIR [ROUND_BYTES]]" >&2
  exit 2
fi
host=$3
input=$4
out=${5:-$dir/results}
roundBytes=${6:-4194304}
mkdir -p "$out"
for order in forward reverse; do
  for comparison in default native offset saturation; do
    if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
    for engine in $engines; do
      name=v8
      if [ "$engine" = bun ]; then name=jsc; fi
      base="$dir/cohort-$target-$name"
      case "$comparison" in
        default) set -- "$base-default.wasm" "$base-arithmetic.wasm";;
        native) set -- "$dir/cohort-native.wasm" "$base-arithmetic.wasm";;
        *) set -- "$base-arithmetic.wasm" "$base-$comparison.wasm";;
      esac
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/applications/run.mjs "$@" "$input" 65536 "$roundBytes" \
        > "$out/$host-word-profiles-$comparison-$engine-$order.jsonl"
    done
  done
done
