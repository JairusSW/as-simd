#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
if [ "${1:-}" = lookup ]; then
  previous="$out/lookup-previous"
  mkdir -p "$previous/corpora/float-formats" "$out/lookup"
  git archive cdafac45 assembly/float | tar -xf - -C "$previous"
  cp corpora/float-formats/bench-convert.ts corpora/float-formats/bench-lookup.ts "$previous/corpora/float-formats/"
  for profile in prior packed; do
    if [ "$profile" = prior ]; then source="$previous/"; else source=; fi
    node_modules/.bin/asc "${source}corpora/float-formats/bench-lookup.ts" --config none --disable simd -O3 \
      --exportRuntime -o "$out/lookup/$profile.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/lookup/$profile.wasm"
  done
  node corpora/float-formats/input.mjs "$out/convert-input.bin" convert
  exit
fi
base=a184ba6f
previous="$out/convert-previous"
modes="convert convert-swar"
case "${1:-}" in
  convert-packed)
    base=75df5b7d
    previous="$out/convert-packed-previous"
    modes=convert-packed
    ;;
  convert-fp6|convert-fp6-mul|convert-fp6-words)
    base=64227bfd
    previous="$out/convert-fp6-previous"
    modes=$1
    ;;
  convert-compact-swar)
    base=569e3375
    previous="$out/convert-compact-swar-previous"
    modes=convert-compact-swar
    ;;
esac
mkdir -p "$previous/corpora/float-formats"
git archive "$base" assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench-convert.ts "$previous/corpora/float-formats/"
for mode in $modes; do
  mkdir -p "$out/$mode"
  feature=--enable
  case "$mode" in *-swar) feature=--disable ;; esac
  for profile in prior packed; do
    if [ "$profile" = prior ]; then source="$previous/"; else source=; fi
    set --
    case "$mode:$profile" in
      convert-fp6:packed) set -- --use AS_SIMD_FP6_PACK_WORDS=0 --use AS_SIMD_FP6_PACK_MULTIPLY=0 ;;
      convert-fp6-mul:packed) set -- --use AS_SIMD_FP6_PACK_WORDS=0 --use AS_SIMD_FP6_PACK_MULTIPLY=1 ;;
    esac
    node_modules/.bin/asc "${source}corpora/float-formats/bench-convert.ts" --config none "$feature" simd -O3 \
      --exportRuntime "$@" -o "$out/$mode/$profile.wasm" -t "$out/$mode/$profile.wat"
    case "$mode" in
      *-swar) wasm-tools validate --features all,-simd,-relaxed-simd "$out/$mode/$profile.wasm" ;;
      convert-packed|convert-fp6*) wasm-tools validate --features all,-relaxed-simd "$out/$mode/$profile.wasm" ;;
    esac
  done
done
node corpora/float-formats/input.mjs "$out/convert-input.bin" convert
