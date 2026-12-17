#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
src=corpora/sparse-classes
asc=node_modules/.bin/asc
if [ "${1:-}" = words ]; then
  arch=${2:?arm64 or x64}
  out="build/rotated-byte-counts/$arch"
  mkdir -p "$out"
  for profile in plain hand; do
    "$asc" "$src/$profile.ts" --config none --enable simd -O3 --exportRuntime -o "$out/$profile.wasm"
  done
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    cp "$out/plain.wasm" "$out/hand.wasm" "$dir/"
    for profile in control:0 auto:1; do
      name=${profile%:*}
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ROTATED_BYTE_COUNTS="${profile#*:}" \
        "$asc" "$src/plain.ts" --config none --disable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/$name.wasm" -t "$dir/$name.wat"
    done
    for profile in control auto; do
      awk '
        /^ \(func / { active = $2 ~ /\/jsonStructural$/ }
        active && $1 ~ /^i64\.(load|popcnt|and|or|xor|add|sub)$/ { print $1 }
      ' "$dir/$profile.wat" > "$dir/$profile.ops"
    done
    test "$(sort -u "$dir/auto.ops" | rg -c '^i64\.(load|popcnt)$')" -eq 2
    if cmp -s "$dir/auto.ops" "$dir/control.ops"; then
      echo "The rotated byte count did not change jsonStructural on $engine" >&2
      exit 1
    fi
    node corpora/swar-byte-counts/check.mjs --structural \
      "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" "$dir/auto.wasm"
  done
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_ROTATED_BYTE_COUNTS=1 \
    "$asc" corpora/swar-byte-counts/edges.ts --config none --disable simd -O3 --exportRuntime \
    --transform ./transform -o "$out/edges.wasm"
  node corpora/swar-byte-counts/check.mjs --edges "$out/edges.wasm"
  "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime -o "$out/cohort-plain.wasm"
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_ROTATED_BYTE_COUNTS=1 \
    "$asc" corpora/applications/index.ts --config none --disable simd -O3 --exportRuntime \
    --transform ./transform -o "$out/cohort-auto.wasm"
  node corpora/check.mjs "$out/cohort-plain.wasm" "$out/cohort-auto.wasm"
  exit 0
fi
mkdir -p "$out"
for mode in hand plain; do
  "$asc" "$src/$mode.ts" --config none --enable simd -O3 -o "$out/sparse-$mode.wasm"
done
for mode in 0 1; do
  AS_SIMD_SPARSE_KEYS="$mode" AS_SIMD_TARGET=x64 "$asc" "$src/plain.ts" --config none --enable simd -O3 --transform ./transform -o "$out/sparse-$mode.wasm"
done
node corpora/check.mjs "$out/sparse-plain.wasm" "$out/sparse-hand.wasm" "$out/sparse-0.wasm" "$out/sparse-1.wasm"
