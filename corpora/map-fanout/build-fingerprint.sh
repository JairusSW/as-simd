#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/map-fanout/fingerprint
src=corpora/map-fanout/fingerprint.ts
asc=node_modules/.bin/asc
mkdir -p "$out"
for entry in plain:0 hand4:1 hand-words:2; do
  "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use "HAND=${entry#*:}" -o "$out/${entry%:*}.wasm"
done
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for entry in grouped:4 words2:words2 words:words word-pack:word-pack; do
    profile=${entry%:*}
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_MAP_OUTPUTS="${entry#*:}" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
      -o "$dir/$profile.wasm" --textFile "$dir/$profile.wat"
  done
  (
    unset AS_SIMD_MAP_OUTPUTS
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
      -o "$dir/default.wasm" --textFile "$dir/default.wat"
  )
  for profile in plain hand4 hand-words; do ln -sf "../$profile.wasm" "$dir/$profile.wasm"; done
  for profile in words2 words word-pack; do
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
  done
  case "$target" in
    x64-jsc) awk '
      /^ \(func / { kernel = /\/(previewFingerprint|mixFingerprint) / }
      kernel && $1 == "i64.mul" { multiplies++ }
      END { exit multiplies < 4 }
    ' "$dir/default.wat" ;;
    *) awk '
      /^ \(func / { kernel = /\/(previewFingerprint|mixFingerprint) / }
      kernel && $1 == "i64.mul" { exit 1 }
    ' "$dir/default.wat" ;;
  esac
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir"/*.wasm
done
