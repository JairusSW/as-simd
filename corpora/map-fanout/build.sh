#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/map-fanout
src=corpora/map-fanout/index.ts
asc=node_modules/.bin/asc
mkdir -p "$out"
for entry in plain:0 hand:1 hand4:2 hand-mixed:3; do
  "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use "HAND=${entry#*:}" -o "$out/${entry%:*}.wasm"
done
for mode in 0 4 mixed extract; do
  AS_SIMD_MAP_OUTPUTS="$mode" "$asc" corpora/map-fanout/edges.ts --config none --enable simd -O3 \
    --transform ./transform -o "$out/edges-$mode.wasm" --textFile "$out/edges-$mode.wat"
done
if ! grep -q 'as-simd-outputs-group' "$out/edges-4.wat"; then
  echo "Expected a fused group with live counters and three outputs" >&2
  exit 1
fi
awk '
  /^ \(func \$.*\/mixedBitselect / { kernel = 1 }
  /^ \(func / && $0 !~ /\/mixedBitselect / { kernel = 0 }
  kernel && /loop \$.*as-simd-outputs-group/ { group = 1 }
  kernel && /loop \$.*as-simd-outputs-tail/ { group = 0 }
  kernel && group && $1 == "i64.store" { words++ }
  kernel && group && $1 == "i16x8.add_sat_s" { vectors++ }
  END { exit words != 8 || vectors != 4 }
' "$out/edges-mixed.wat"
node corpora/map-fanout/check.mjs "$out/edges-0.wasm" "$out"/edges-*.wasm
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for entry in control:0 interleaved:1 grouped:4 mixed:mixed extract:extract; do
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_MAP_OUTPUTS="${entry#*:}" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform -o "$dir/${entry%:*}.wasm"
  done
  (
    unset AS_SIMD_MAP_OUTPUTS
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
      -o "$dir/default.wasm"
  )
  case "$target" in
    x64-v8|x64-jsc|x64-wago)
      if cmp -s "$dir/default.wasm" "$dir/control.wasm" || cmp -s "$dir/default.wasm" "$dir/grouped.wasm"; then
        echo "Expected a distinct default schedule for $target" >&2
        exit 1
      fi
      ;;
    *) cmp "$dir/default.wasm" "$dir/control.wasm" ;;
  esac
  for profile in plain hand hand4 hand-mixed; do
    ln -sf "../$profile.wasm" "$dir/$profile.wasm"
  done
  for pair in control:interleaved interleaved:grouped grouped:mixed mixed:extract; do
    if cmp -s "$dir/${pair%:*}.wasm" "$dir/${pair#*:}.wasm"; then
      echo "Expected distinct schedules $pair for $target" >&2
      exit 1
    fi
  done
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir"/*.wasm
done
