#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=${AS_SIMD_FANOUT_MODULES:-build/map-forward-statistics}
profile=${AS_SIMD_FORWARD_STATS_PROFILE:-experimental}
asc=node_modules/.bin/asc
mkdir -p "$out"
for reduce in 0 1 batch-sum; do
  AS_SIMD_MAP_FORWARD=grouped AS_SIMD_MAP_FORWARD_REDUCE="$reduce" \
    "$asc" corpora/map-fanout/statistics-live.ts --config none --enable simd -O3 \
    --transform ./transform -o "$out/live-$reduce.wasm" --textFile "$out/live-$reduce.wat"
done
if ! awk '
  /loop .*as-simd-outputs-group$/ { active = 1 }
  active && /i16x8.max_u/ { peak = 1 }
  active && /i16x8.min_u/ { fusedDependent = 1 }
  /br_if .*as-simd-outputs-group$/ { active = 0 }
  END { exit !peak || fusedDependent }
' "$out/live-1.wat"; then
  echo "Expected only the independent statistic inside the forwarded loop" >&2
  exit 1
fi
awk '
  /loop .*as-simd-outputs-group-batch-counts$/ { batch = 1 }
  batch && /i16x8.shr_u/ { extracted = 1 }
  /br_if .*as-simd-outputs-group-batch-counts$/ { batch = 0 }
  END { exit !extracted }
' "$out/live-batch-sum.wat"
node corpora/map-fanout/check.mjs "$out/live-0.wasm" "$out/live-1.wasm" "$out/live-batch-sum.wasm"
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for variant in plain control hand4 packed default; do
    hand=0
    reduce=0
    set -- --transform ./transform
    case "$variant" in
      plain) set -- ;;
      hand4) hand=1; set -- ;;
      packed) reduce=pack ;;
      default) reduce=1 ;;
    esac
    (
      export AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_MAP_FORWARD=grouped
      export AS_SIMD_MAP_FORWARD_REDUCE="$reduce" AS_SIMD_MAP_FORWARD_ALIASES=0
      split=${AS_SIMD_MAP_SPLIT_EXTREMA:-2}
      unset AS_SIMD_MAP_SPLIT_EXTREMA
      if [ "$profile" = selected ]; then
        case "$variant" in
          control|default) unset AS_SIMD_MAP_FORWARD AS_SIMD_MAP_FORWARD_ALIASES ;;
        esac
        if [ "$variant" = default ]; then unset AS_SIMD_MAP_FORWARD_REDUCE; fi
      elif [ "$profile" = batched ]; then
        case "$variant" in
          control) export AS_SIMD_MAP_FORWARD_REDUCE=pack ;;
          default) export AS_SIMD_MAP_FORWARD_REDUCE=batch-sum ;;
        esac
      elif [ "$profile" = extrema ]; then
        case "$variant" in
          control) export AS_SIMD_MAP_FORWARD_REDUCE=batch-sum ;;
          default) export AS_SIMD_MAP_FORWARD_REDUCE=batch-sum AS_SIMD_MAP_SPLIT_EXTREMA="$split" ;;
        esac
      elif [ "$profile" = portable ]; then
        unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_MAP_FORWARD_JOIN AS_SIMD_MAP_FORWARD_ALIASES
        if [ "$variant" = control ]; then unset AS_SIMD_MAP_FORWARD AS_SIMD_MAP_FORWARD_REDUCE; fi
      fi
      "$asc" corpora/map-fanout/statistics.ts --config none --enable simd -O3 --exportRuntime \
        --use "HAND=$hand" "$@" -o "$dir/$variant.wasm" --textFile "$dir/$variant.wat"
    )
  done
  for variant in control packed default; do
    case "$variant" in
      control)
        case "$profile" in experimental|extrema) expected=0 ;; batched) expected=1 ;; *) continue ;; esac ;;
      packed) expected=1 ;;
      default)
        if [ "$profile" = batched ] || [ "$profile" = extrema ] ||
           { [ "$profile" = selected ] && [ "${target%-*}" = arm64 ]; }; then expected=0
        else expected=4; fi ;;
    esac
    if ! awk -v expected="$expected" '
      /loop .*as-simd-outputs-group$/ { active = 1; loads = 0; stores = 0; counts = 0 }
      active && /v128.load/ { loads++ }
      active && /v128.store/ { stores++ }
      active && /i32.popcnt/ { counts++ }
      /br_if .*as-simd-outputs-group$/ {
        if (loads != 8 || stores != 8 || counts != expected) bad = 1
        active = 0
        groups++
      }
      END { exit bad || groups != 2 }
    ' "$dir/$variant.wat"; then
      echo "Unexpected SIMD load, store or popcount count in $target $variant" >&2
      exit 1
    fi
  done
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand4.wasm" \
    "$dir/packed.wasm" "$dir/default.wasm"
done
