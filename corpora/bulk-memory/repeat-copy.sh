#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
action=${2:?build or measure}
sweep=${AS_SIMD_REPEAT_COPY_SWEEP:-growth}
case "$sweep" in
  growth) directory=repeat-copy; baseline=0; candidate=1 ;;
  tile) directory=repeat-copy-tile; baseline=1; candidate=tile ;;
  adaptive) directory=repeat-copy-adaptive; baseline=tile; candidate=adaptive ;;
  vector4|vector8) directory=repeat-copy-$sweep; baseline=tile; candidate=tile ;;
  *) exit 2 ;;
esac
out="${AS_SIMD_REPEAT_RESULTS:-build/$directory/$arch}"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  build)
    for engine in v8 jsc wago; do
      mkdir -p "$out/$engine"
      for profile in plain control auto hand word-control word-auto; do
        set -- --transform ./transform
        hand=0 repeat=0 simd=--enable vectors=0
        case "$profile" in
          plain) set -- ;;
          hand) set --; hand=1 ;;
          control) repeat=$baseline ;;
          auto) repeat=$candidate ;;
          word-control) simd=--disable; repeat=$baseline ;;
          word-auto) simd=--disable; repeat=$candidate ;;
        esac
        case "$sweep:$profile" in
          vector4:auto) vectors=4 ;;
          vector8:auto) vectors=8 ;;
          vector*:hand) hand=2 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_REPEAT_COPY="$repeat" \
          AS_SIMD_NATIVE_COPY="$vectors" \
          AS_SIMD_BYTE_INDEX_BULK=1 AS_SIMD_FORWARD_WORD_BULK=1 \
          node_modules/.bin/asc corpora/bulk-memory/repeat-copy.ts --config none "$simd" simd \
          -O3 --exportRuntime --use HAND="$hand" "$@" -o "$out/$engine/$profile.wasm" \
          --textFile "$out/$engine/$profile.wat"
      done
      if [ "$sweep" = vector4 ] || [ "$sweep" = vector8 ]; then
        for kernel in Cursor Indexed Remaining; do
          awk -v kernel="$kernel" '
            $1 == "(func" { active = $2 ~ ("/(repeat|copy)" kernel "$") }
            active && /as-simd-vector-copy/ { matched = 1 }
            END { exit !matched }
          ' "$out/$engine/auto.wat"
        done
      fi
      for profile in auto word-auto; do
        for kernel in Cursor Indexed Remaining; do
          awk -v kernel="$kernel" '
            $1 == "(func" { active = $2 ~ ("/(repeat|copy)" kernel "$") }
            active && $1 == "memory.copy" { copies++ }
            END { exit copies < 2 }
          ' "$out/$engine/$profile.wat"
        done
      done
    done
    if [ "$sweep" = adaptive ]; then
      cohort=corpora/applications/index.ts
      node_modules/.bin/asc "$cohort" --config none --enable simd -O3 --exportRuntime -o "$out/cohort-plain.wasm"
      for mode in enable disable; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_REPEAT_COPY=adaptive \
          AS_SIMD_FORWARD_WORD_BULK=1 node_modules/.bin/asc "$cohort" --config none "--$mode" simd \
          -O3 --exportRuntime --transform ./transform -o "$out/cohort-$mode.wasm"
      done
      node corpora/check.mjs "$out/cohort-plain.wasm" "$out/cohort-enable.wasm" "$out/cohort-disable.wasm"
    fi
    ;;
  measure)
    for layout in ${AS_SIMD_REPEAT_LAYOUTS:-disjoint 15 17 4096}; do
      unset AS_SIMD_FORWARD_OVERLAP
      if [ "$layout" != disjoint ]; then export AS_SIMD_FORWARD_OVERLAP="$layout"; fi
      AS_SIMD_PAIRED_BASELINES="plain control hand word-control" \
        AS_SIMD_PAIRED_RESULTS="$out/results/$layout" AS_SIMD_PAIRED_PHASE=0 \
        sh corpora/measure-paired-streams.sh "$out" repeat-copy "$revision" auto word-auto
    done
    ;;
  *) exit 2 ;;
esac
