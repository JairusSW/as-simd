#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
mode=${2:-}
case "$mode" in
  '') out="build/swar-byte-counts/$arch" ;;
  packed|factored|factored-production|interval-xor|interval-wrap) out="build/swar-byte-counts-$mode/$arch" ;;
  *) exit 2 ;;
esac
asc=node_modules/.bin/asc
if [ "$mode" = factored-production ] || [ "${mode#interval-}" != "$mode" ]; then
  reference="build/swar-byte-counts-factored/$arch"
  if [ ! -f "$reference/prior.wasm" ]; then sh "$0" "$arch" factored; fi
  for engine in v8 jsc wago; do
    mkdir -p "$out/$engine"
    for variant in value auto; do
      (
        if [ "$mode" = factored-production ]; then
          export AS_SIMD_WORD_BYTE_REDUCTION=ordinary
          counts=direct
          if [ "$variant" = auto ]; then counts=factored; fi
        else
          unset AS_SIMD_WORD_BYTE_REDUCTION
          counts=factored
          if [ "$variant" = auto ]; then counts="factored-${mode#interval-}"; fi
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BYTE_COUNTS="$counts" \
          "$asc" corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd \
          --transform ./transform -o "$out/$engine/$variant.wasm" -t "$out/$engine/$variant.wat"
      )
    done
    if [ "${mode#interval-}" != "$mode" ]; then
      # Require the candidate to lower the expected classifiers directly,
      # and require the interval arithmetic to differ from the control.
      for name in hexDigits base64Alphabet uriUnreserved; do
        for variant in value auto; do
          awk -v name="\$corpora/applications/text/$name" '
            /^ \(func / { active = $2 == name }
            active && ($1 ~ /^i64\.(and|or|xor|add|sub|shr_u|load|popcnt)$/ || $1 == "call") { print $1 }
          ' "$out/$engine/$variant.wat" > "$out/$engine/$name-$variant.ops"
        done
        if cmp -s "$out/$engine/$name-value.ops" "$out/$engine/$name-auto.ops" ||
            ! rg -q '^i64.load$' "$out/$engine/$name-auto.ops" ||
            rg -q '^call$' "$out/$engine/$name-auto.ops"; then
          echo "Expected packed interval arithmetic for $engine/$name" >&2
          exit 1
        fi
      done
    fi
    if [ "$arch" = arm64 ] && {
      { [ "$mode" = interval-wrap ] && [ "$engine" = wago ]; } ||
      { [ "$mode" = interval-xor ] && [ "$engine" != wago ]; }
    }; then
      (
        unset AS_SIMD_WORD_BYTE_COUNTS AS_SIMD_WORD_BYTE_REDUCTION
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd \
          --transform ./transform -o "$out/$engine/default.wasm"
      )
      cmp "$out/$engine/auto.wasm" "$out/$engine/default.wasm"
    fi
    node corpora/check.mjs "$reference/plain.wasm" "$out/$engine/value.wasm" "$out/$engine/auto.wasm"
    set --
    if [ "${mode#interval-}" != "$mode" ]; then set -- --batches; fi
    node corpora/swar-byte-counts/check.mjs "$@" "$out/$engine/value.wasm" "$out/$engine/auto.wasm"
    for variant in plain hand; do cp "$reference/$variant.wasm" "$out/$engine/$variant.wasm"; done
  done
  for variant in control prior; do cp "$reference/$variant.wasm" "$out/wago/$variant.wasm"; done
  if [ "${mode#interval-}" != "$mode" ]; then
    for setting in factored "factored-${mode#interval-}"; do
      AS_SIMD_TARGET="$arch" AS_SIMD_WORD_BYTE_COUNTS="$setting" "$asc" corpora/swar-byte-counts/edges.ts \
        --config none --exportRuntime -O3 --disable simd --transform ./transform -o "$out/edge-$setting.wasm"
    done
    node corpora/swar-byte-counts/check.mjs --edges "$out"/edge-*.wasm
  fi
  exit 0
fi
export AS_SIMD_WORD_LANE_ALGEBRA=0
mkdir -p "$out"
"$asc" corpora/applications/index.ts --config none --exportRuntime -O3 --enable simd -o "$out/plain.wasm"
"$asc" corpora/handwritten/index.ts --config none --exportRuntime -O3 --enable simd -o "$out/hand.wasm"
for variant in control prior value auto; do
  counts=0
  sparse=0
  case "$variant" in
    prior) sparse=local;;
    value) if [ -n "$mode" ]; then counts=direct; else counts=1; fi;;
    auto)
      case "$mode" in
        packed) counts=pack ;;
        factored) counts=factored ;;
        *) counts=direct ;;
      esac
      ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_INLINE_WORDS=masks AS_SIMD_WORD_BYTE_COUNTS="$counts" AS_SIMD_SPARSE_COUNTS="$sparse" AS_SIMD_WORD_LOCALS=0 \
    "$asc" corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform \
    -o "$out/$variant.wasm" -t "$out/$variant.wat"
done
expected=2
if [ "$mode" = packed ]; then expected=1; fi
awk -v counts="$expected" '
  function check() {
    if (scanner && (loads != 2 || popcounts != counts || calls)) invalid = 1
  }
  /^ \(func / {
    check()
    scanner = $2 ~ /^\$corpora\/applications\/(text|json)\//
    loads = popcounts = calls = 0
    scanners += scanner
  }
  scanner && $1 == "i64.load" { ++loads }
  scanner && $1 == "i64.popcnt" { ++popcounts }
  scanner && $1 == "call" { ++calls }
  END { check(); if (scanners != 11 || invalid) exit 1 }
' "$out/auto.wat"
if [ -z "$mode" ]; then
  (
    unset AS_SIMD_WORD_BYTE_COUNTS AS_SIMD_SPARSE_COUNTS AS_SIMD_INLINE_WORDS
    AS_SIMD_TARGET="$arch" AS_SIMD_WORD_LOCALS=0 "$asc" corpora/applications/index.ts --config none --exportRuntime \
      -O3 --disable simd --transform ./transform -o "$out/default.wasm"
  )
  cmp "$out/default.wasm" "$out/auto.wasm"
fi
node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/prior.wasm" "$out/value.wasm" "$out/auto.wasm"
node corpora/swar-byte-counts/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/auto.wasm" "$out/value.wasm"
for variant in 0 1 direct pack factored; do
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_BYTE_COUNTS="$variant" "$asc" corpora/swar-byte-counts/edges.ts \
    --config none --exportRuntime -O3 --disable simd --transform ./transform -o "$out/edge-$variant.wasm"
done
node corpora/swar-byte-counts/check.mjs --edges "$out"/edge-*.wasm
