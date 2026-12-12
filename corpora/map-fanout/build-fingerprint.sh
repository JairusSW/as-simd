#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/map-fanout/fingerprint
src=corpora/map-fanout/fingerprint.ts
asc=node_modules/.bin/asc
hands="plain:0 hand4:1 hand-words:2"
schedules="grouped:4 words2:words2 words:words word-pack:word-pack"
suite=${AS_SIMD_FINGERPRINT_SUITE:-}
shifted=0
if [ "$suite" = sources ] || [ "$suite" = shifted ] || [ "$suite" = finalizer ] || [ "$suite" = pipeline ]; then
  out=build/map-fanout/fingerprint-sources
  hands="plain:0 hand-words:2 hand-gather:3"
  schedules="grouped:4 words:words word-pack:word-pack word-extract:word-extract word-gather:word-gather"
fi
if [ "$suite" = shifted ]; then
  out=build/map-fanout/fingerprint-shifted
  shifted=1
elif [ "$suite" = finalizer ]; then
  out=build/map-fanout/fingerprint-finalizer
  shifted=2
elif [ "$suite" = pipeline ]; then
  out=build/map-fanout/fingerprint-pipeline
  shifted=2
  schedules="$schedules words-index:words-index pipeline2:words-pipeline2 pipeline4:words-pipeline4 pipeline-index:words-pipeline-index pipeline-vector:words-pipeline-vector"
fi
out=${AS_SIMD_FINGERPRINT_MODULES:-$out}
mkdir -p "$out"
for entry in $hands; do
  "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use "HAND=${entry#*:}" \
    --use "SHIFTED=$shifted" -o "$out/${entry%:*}.wasm"
done
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for entry in $schedules; do
    profile=${entry%:*}
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_MAP_OUTPUTS="${entry#*:}" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --use "SHIFTED=$shifted" --transform ./transform \
      -o "$dir/$profile.wasm" --textFile "$dir/$profile.wat"
  done
  (
    unset AS_SIMD_MAP_OUTPUTS
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --use "SHIFTED=$shifted" --transform ./transform \
      -o "$dir/default.wasm" --textFile "$dir/default.wat"
  )
  for entry in $hands; do
    profile=${entry%:*}
    ln -sf "../$profile.wasm" "$dir/$profile.wasm"
  done
  for entry in $schedules; do
    profile=${entry%:*}
    if [ "$profile" = grouped ]; then continue; fi
    if ! grep -q 'as-simd-outputs-group' "$dir/$profile.wat" ||
        cmp -s "$dir/$profile.wasm" "$dir/grouped.wasm"; then
      echo "Expected a distinct fused schedule for $profile on $target" >&2
      exit 1
    fi
    awk '
      /^ \(func / {
        kernel = ""
        if (/\/previewFingerprint /) kernel = "preview"
        if (/\/mixFingerprint /) kernel = "mix"
      }
      kernel != "" && $1 == "i64.mul" { multiplies[kernel]++ }
      END { exit multiplies["preview"] < 2 || multiplies["mix"] < 2 }
    ' "$dir/$profile.wat"
    if [ "$shifted" = 1 ]; then
      rg -q 'i64\.shr_u' "$dir/$profile.wat"
      rg -q 'i64\.shr_s' "$dir/$profile.wat"
    elif [ "$shifted" = 2 ]; then
      rg -q 'i64\.shr_u' "$dir/$profile.wat"
    fi
  done
  case "$target-$shifted" in
    arm64-v8-2|arm64-jsc-2|arm64-wago-2) awk -v target="$target" '
      /^ \(func / {
        kernel = ""
        if (/\/previewFingerprint /) kernel = "preview"
        if (/\/mixFingerprint /) kernel = "mix"
      }
      kernel != "" && $1 == "i64.mul" { multiplies[kernel]++ }
      kernel == "mix" && $1 == "i64x2.extract_lane" { extracts++ }
      kernel == "mix" && $1 == "i64x2.sub" { vectorSubtracts++ }
      END {
        exit multiplies["preview"] < 4 || multiplies["mix"] < 4 ||
          (target != "arm64-wago" && (extracts < 4 || vectorSubtracts < 4))
      }
    ' "$dir/default.wat" ;;
    x64-jsc-*) awk '
      /^ \(func / { kernel = /\/(previewFingerprint|mixFingerprint) / }
      kernel && $1 == "i64.mul" { multiplies++ }
      END { exit multiplies < 4 }
    ' "$dir/default.wat" ;;
    arm64-v8-*) awk '
      /^ \(func / {
        kernel = ""
        if (/\/previewFingerprint /) kernel = "preview"
        if (/\/mixFingerprint /) kernel = "mix"
      }
      kernel != "" && $1 == "i64.mul" { multiplies[kernel]++ }
      END { exit multiplies["preview"] < 2 || multiplies["mix"] }
    ' "$dir/default.wat" ;;
    *) awk '
      /^ \(func / { kernel = /\/(previewFingerprint|mixFingerprint) / }
      kernel && $1 == "i64.mul" { exit 1 }
    ' "$dir/default.wat" ;;
  esac
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir"/*.wasm
done
