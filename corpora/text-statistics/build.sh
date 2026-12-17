#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=${AS_SIMD_TEXT_MODULES:-build/text-statistics}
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
  if [ "${AS_SIMD_TEXT_TABLE:-0}" = 1 ]; then
    for profile in table table-mixed; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_FUSION="batch-$profile" \
        "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
          --transform ./transform -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      rg -q 'loop \$[^ ]*fused-scan-batch-table' "$dir/$profile.wat"
    done
    if cmp -s "$dir/table.wasm" "$dir/table-mixed.wasm"; then
      echo "Expected independent GP counts in the mixed table schedule" >&2
      exit 1
    fi
  fi
  if [ "${AS_SIMD_TEXT_GP_BATCH:-0}" = 1 ]; then
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_FUSION=batch-gp \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
      --transform ./transform -o "$dir/batch-gp.wasm" -t "$dir/batch-gp.wat"
    rg -q 'loop \$[^ ]*fused-scan-batch-gp' "$dir/batch-gp.wat"
  fi
  if cmp -s "$dir/fused.wasm" "$dir/control.wasm" || cmp -s "$dir/mixed.wasm" "$dir/fused.wasm" ||
      cmp -s "$dir/batch.wasm" "$dir/fused.wasm"; then
    echo "Expected distinct fused schedules for $target" >&2
    exit 1
  fi
  if [ "$engine" = jsc ]; then
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_FUSION=batch-shared \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
        --transform ./transform -o "$dir/batch-shared.wasm"
  fi
  if [ "$arch" = arm64 ] || [ "$arch" = x64 ]; then
    schedule=batch
    if [ "$engine" = jsc ]; then schedule=batch-shared; fi
    (
      unset AS_SIMD_SCAN_FUSION AS_SIMD_SCAN_BANKS
      # Keep the control binaries used by the archived comparisons.
      if [ "${AS_SIMD_TEXT_BANKS:-0}" = 1 ] || [ "${AS_SIMD_TEXT_TABLE:-0}" = 1 ]; then
        export AS_SIMD_SCAN_FUSION="$schedule" AS_SIMD_SCAN_SHORT_BATCH=0
      elif [ "${AS_SIMD_TEXT_GP_BATCH:-0}" = 1 ] || [ "${AS_SIMD_TEXT_GROUP_SUMS:-0}" = 1 ]; then
        export AS_SIMD_SCAN_FUSION="$schedule"
        unset AS_SIMD_SCAN_SHORT_BATCH
        if [ "$arch" = arm64 ] && [ "$engine" != wago ]; then
          export AS_SIMD_SCAN_SHORT_BATCH=1
        fi
      else
        unset AS_SIMD_SCAN_SHORT_BATCH
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
          --transform ./transform -o "$dir/default.wasm"
    )
    if [ "${AS_SIMD_TEXT_BANKS:-0}" = 1 ] || [ "${AS_SIMD_TEXT_TABLE:-0}" = 1 ] || \
        [ "$arch" != arm64 ] || [ "$engine" = wago ]; then
      cmp "$dir/$schedule.wasm" "$dir/default.wasm"
    fi
  fi
  if [ "${AS_SIMD_TEXT_BANKS:-0}" = 1 ]; then
    for item in banks2:2:0 banks4:4:0 short:1:1 short-banks2:2:1; do
      profile=${item%%:*}
      options=${item#*:}
      banks=${options%:*}
      short=${options#*:}
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_FUSION="$schedule" \
        AS_SIMD_SCAN_BANKS="$banks" AS_SIMD_SCAN_SHORT_BATCH="$short" \
        "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
        --transform ./transform -o "$dir/$profile.wasm"
      if cmp -s "$dir/default.wasm" "$dir/$profile.wasm"; then
        echo "Expected $profile to change the scan schedule for $target" >&2
        exit 1
      fi
    done
    if [ "$arch" = arm64 ] && [ "$engine" != wago ]; then
      (
        unset AS_SIMD_SCAN_FUSION AS_SIMD_SCAN_BANKS AS_SIMD_SCAN_SHORT_BATCH
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_FUSION="$schedule" AS_SIMD_SCAN_SHORT_BATCH=1 \
          "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
            --transform ./transform -o "$dir/selected.wasm"
      )
      cmp "$dir/short.wasm" "$dir/selected.wasm"
    fi
  fi
  if [ "${AS_SIMD_TEXT_GROUP_SUMS:-0}" = 1 ]; then
    short=0
    if [ "$arch" = arm64 ] && [ "$engine" != wago ]; then short=1; fi
    for width in 2 4; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_FUSION="$schedule" \
        AS_SIMD_SCAN_SHORT_BATCH="$short" AS_SIMD_SCAN_GROUP_SUM="$width" \
        "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
          --transform ./transform -o "$dir/sum$width.wasm" -t "$dir/sum$width.wat"
      awk -v suffix="-fused-scan-batch-sum$width" -v expected="$((12 / width))" '
        $1 == "loop" && $2 ~ (suffix "$") { label = $2; loads = 0; updates = 0 }
        label && $1 == "v128.load" { loads++ }
        label && $1 == "i8x16.sub" { updates++ }
        label && $1 == "br_if" && $2 == label {
          if (loads != 4 || updates != expected) bad = 1
          groups++
          label = ""
        }
        END { exit !(groups == 2 && !bad) }' "$dir/sum$width.wat"
    done
  fi
  node corpora/text-statistics/check.mjs "$dir"/*.wasm
done
for mode in 1 mixed batch; do
  AS_SIMD_SCAN_FUSION="$mode" "$asc" corpora/text-statistics/live.ts --config none \
    --enable simd -O3 --transform ./transform -o "$out/live-$mode.wasm"
done
if [ "${AS_SIMD_TEXT_BANKS:-0}" = 1 ]; then
  AS_SIMD_SCAN_FUSION=batch AS_SIMD_SCAN_BANKS=2 AS_SIMD_SCAN_SHORT_BATCH=1 \
    "$asc" corpora/text-statistics/live.ts --config none --enable simd -O3 --transform ./transform \
    -o "$out/live-short-banks2.wasm"
fi
if [ "${AS_SIMD_TEXT_GROUP_SUMS:-0}" = 1 ]; then
  AS_SIMD_SCAN_FUSION=batch-shared AS_SIMD_SCAN_SHORT_BATCH=1 AS_SIMD_SCAN_GROUP_SUM=4 \
    "$asc" corpora/text-statistics/live.ts --config none --enable simd -O3 \
    --transform ./transform -o "$out/live-sum4.wasm"
fi
node corpora/text-statistics/check.mjs "$out"/live-*.wasm
if [ "${AS_SIMD_TEXT_GP_BATCH:-0}" = 1 ]; then
  for prefix in 0 64 128 192; do
    AS_SIMD_SCAN_FUSION=batch-gp "$asc" corpora/text-statistics/prefix.ts --config none --enable simd -O3 \
      --use "PREFIX=$prefix" --transform ./transform -o "$out/prefix-$prefix.wasm" -t "$out/prefix-$prefix.wat"
    rg -q 'loop \$[^ ]*fused-scan-batch-gp' "$out/prefix-$prefix.wat"
  done
  node corpora/text-statistics/check.mjs "$out"/prefix-*.wasm
fi
