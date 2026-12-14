#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
previous="$out/mx-encode-previous"
base=64cea213
modes="simd swar"
case "${1:-}" in
  finite-simd)
    previous="$out/mx-encode-finite-simd-previous"
    base=97927fe0
    modes=$1
    ;;
  batch|reduce)
    previous="$out/mx-encode-batch-previous"
    base=88a43839
    modes=$1
    ;;
  compact-swar|finite-swar)
    previous="$out/convert-compact-swar-previous"
    base=569e3375
    modes=$1
    ;;
esac
mkdir -p "$previous/corpora/float-formats"
git archive "$base" assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench-mx-encode.ts "$previous/corpora/float-formats/"
for mode in $modes; do
  dir="$out/mx-encode-$mode"
  mkdir -p "$dir"
  feature=--enable
  case "$mode" in *swar) feature=--disable ;; esac
  for profile in prior packed; do
    source=
    if [ "$profile" = prior ]; then source="$previous/"; fi
    set --
    case "$mode:$profile" in
      reduce:packed) set -- --use AS_SIMD_MX_VECTOR_SCALE=1 ;;
      compact-swar:packed) set -- --use AS_SIMD_MX_FINITE_ROUND=0 ;;
      finite-simd:*) set -- -t "$dir/$profile.wat" ;;
    esac
    node_modules/.bin/asc "${source}corpora/float-formats/bench-mx-encode.ts" --config none "$feature" simd -O3 \
      --exportRuntime "$@" -o "$dir/$profile.wasm"
    if [ "$feature" = --disable ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    fi
  done
done
node corpora/float-formats/input.mjs "$out/mx-encode-input.bin" mx-encode
