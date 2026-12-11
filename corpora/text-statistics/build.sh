#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/text-statistics
src=corpora/text-statistics/index.ts
asc=node_modules/.bin/asc
mkdir -p "$out"
for entry in plain:0 hand:1 hand-mixed:2 hand-batch:3; do
  "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use "HAND=${entry#*:}" \
    -o "$out/${entry%:*}.wasm"
done
for target in "$@"; do
  arch=${target%-*}
  engine=${target#*-}
  dir="$out/$target"
  mkdir -p "$dir"
  for profile in control:0 fused:1 mixed:mixed batch:batch; do
    mode=${profile#*:}
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_FUSION="$mode" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
        --transform ./transform -o "$dir/${profile%:*}.wasm"
  done
  for profile in plain hand hand-mixed hand-batch; do ln -sf "../$profile.wasm" "$dir/$profile.wasm"; done
  if cmp -s "$dir/fused.wasm" "$dir/control.wasm" || cmp -s "$dir/mixed.wasm" "$dir/fused.wasm" ||
      cmp -s "$dir/batch.wasm" "$dir/fused.wasm"; then
    echo "Expected distinct fused schedules for $target" >&2
    exit 1
  fi
  if [ "$target" = arm64-jsc ]; then
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_FUSION=batch-shared \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
        --transform ./transform -o "$dir/batch-shared.wasm"
  fi
  if [ "$arch" = arm64 ] || [ "$arch" = x64 ]; then
    schedule=batch
    if [ "$target" = arm64-jsc ]; then schedule=batch-shared; fi
    (
      unset AS_SIMD_SCAN_FUSION
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
          --transform ./transform -o "$dir/default.wasm"
    )
    cmp "$dir/$schedule.wasm" "$dir/default.wasm"
  fi
  node corpora/text-statistics/check.mjs "$dir"/*.wasm
done
for mode in 1 mixed batch; do
  AS_SIMD_SCAN_FUSION="$mode" "$asc" corpora/text-statistics/live.ts --config none \
    --enable simd -O3 --transform ./transform -o "$out/live-$mode.wasm"
done
node corpora/text-statistics/check.mjs "$out"/live-*.wasm
