#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
engine=${2:-v8}
out="build/alu-mix/two-source/$arch/$engine"
mkdir -p "$out"
profiles="plain hand gp-loads vector-loads"
prepared="${3:-}"
if [ "$prepared" = --inputs ]; then profiles="$profiles vector-inputs inputs-gp-store simd all-gp selected"; fi
for mode in $profiles; do
  set --
  if [ "$mode" = selected ]; then
    env -u AS_SIMD_MIXED_TWO_LOADS -u AS_SIMD_MIXED_WORD_MEMORY -u AS_SIMD_MIXED_WORD_INPUTS \
      -u AS_SIMD_ARM_SCHEDULE -u AS_SIMD_MIXED_WORD_MODE -u AS_SIMD_MIXED_LANES -u AS_SIMD_PORTABLE_STREAMS \
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      node_modules/.bin/asc corpora/alu-mix/two-source.ts --config none --enable simd -O3 \
        --exportRuntime --transform ./transform -o "$out/$mode.wasm" -t "$out/$mode.wat"
    continue
  fi
  memory=0
  prepare=0
  unset AS_SIMD_MIXED_LANES AS_SIMD_PORTABLE_STREAMS AS_SIMD_MIXED_WORD_MODE
  case "$mode" in
    hand) set -- --use HAND_MIXED=1 ;;
    gp-loads) set -- --transform ./transform ;;
    vector-loads) memory=both; set -- --transform ./transform ;;
    vector-inputs) memory=both; prepare=1; set -- --transform ./transform ;;
    inputs-gp-store) memory=load; prepare=1; set -- --transform ./transform ;;
    simd) export AS_SIMD_MIXED_LANES=0 AS_SIMD_PORTABLE_STREAMS=1; set -- --transform ./transform ;;
    all-gp) export AS_SIMD_MIXED_WORD_MODE=gp; set -- --transform ./transform ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MIXED_TWO_LOADS=1 \
    AS_SIMD_MIXED_WORD_MEMORY="$memory" AS_SIMD_MIXED_WORD_INPUTS="$prepare" AS_SIMD_ARM_SCHEDULE=mixed \
    node_modules/.bin/asc corpora/alu-mix/two-source.ts --config none --enable simd -O3 \
    --exportRuntime "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
for mode in $profiles; do
  sed -n '/^ (func .*\/saltedFinalize (param/,/^ )/p' "$out/$mode.wat" > "$out/$mode-kernel.wat"
  if [ "$mode" != plain ] && [ "$mode" != simd ] && [ "$mode" != selected ]; then rg -q 'i64\.mul' "$out/$mode-kernel.wat"; fi
  rg -q 'i64x2\.mul' "$out/$mode-kernel.wat"
done
rg -q 'i64\.load' "$out/gp-loads-kernel.wat"
rg -q 'i64x2\.extract_lane' "$out/vector-loads-kernel.wat"
if rg -q 'i64\.load' "$out/vector-loads-kernel.wat"; then
  echo 'The vector-memory schedule still splits a source load' >&2
  exit 1
fi
set -- "$out/plain.wasm" "$out/hand.wasm" "$out/gp-loads.wasm" "$out/vector-loads.wasm"
if [ "$prepared" = --inputs ]; then
  baseline=$(rg -c 'i64x2\.extract_lane' "$out/vector-loads-kernel.wat")
  for mode in vector-inputs inputs-gp-store; do
    extracts=$(rg -c 'i64x2\.extract_lane' "$out/$mode-kernel.wat")
    test "$((extracts * 2))" -eq "$baseline"
  done
  if rg -q 'i64\.mul' "$out/simd-kernel.wat"; then
    echo 'The SIMD control still lowers multiplications to GP lanes' >&2
    exit 1
  fi
  if [ "$arch" = arm64 ]; then
    # Count each bulk loop separately from its ordered SIMD tail.
    awk '
      /loop .*as-simd-bulk$/ { bulk=1 }
      bulk && /i64x2\.mul/ { vector[FILENAME]++ }
      bulk && /i64\.mul/ { word[FILENAME]++ }
      /br_if .*as-simd-bulk$/ { bulk=0 }
      END {
        simd=ARGV[1]; gp=ARGV[2]; mixed=ARGV[3]
        width=vector[simd]
        exit !(width > 0 && word[simd] == 0 && vector[gp] == 0 && word[gp] == 2 * width &&
          vector[mixed] > 0 && word[mixed] > 0 && 2 * vector[mixed] + word[mixed] == 2 * width)
      }
    ' "$out/simd-kernel.wat" "$out/all-gp-kernel.wat" "$out/inputs-gp-store-kernel.wat"
    case "$engine" in
      jsc) cmp "$out/selected.wasm" "$out/inputs-gp-store.wasm" ;;
      v8|wago) cmp "$out/selected.wasm" "$out/gp-loads.wasm" ;;
    esac
  fi
  set -- "$@" "$out/vector-inputs.wasm" "$out/inputs-gp-store.wasm" "$out/simd.wasm" "$out/all-gp.wasm" "$out/selected.wasm"
fi
for module in "$@"; do wasm-tools validate --features all,-relaxed-simd "$module"; done
node corpora/check.mjs "$@"
node corpora/stream-order/traps.mjs "$@"
