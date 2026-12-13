#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${2:?architecture}
root=build/corpora/packed-lane
src=corpora/branch-masks
case "${1:-}" in
  build)
    for engine in v8 jsc wago; do
      out="$root/$arch-$engine"
      mkdir -p "$out"
      for mode in plain control mask hand packed; do
        entry="$src/scan.ts"
        export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
        export AS_SIMD_PACKED_LANE_SENTINEL=0 AS_SIMD_SHARED_MASKS=0 AS_SIMD_MASK_SENTINEL=1 AS_SIMD_PACKED_LANE_COUNT=ctz
        set --
        case "$mode" in
          hand) entry="$src/hand-sentinel.ts" ;;
          control|mask|packed) set -- --transform ./transform ;;
        esac
        if [ "$mode" = mask ]; then AS_SIMD_SHARED_MASKS=1; fi
        if [ "$mode" = packed ]; then AS_SIMD_PACKED_LANE_SENTINEL=1; fi
        if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
        node_modules/.bin/asc "$entry" --config none -O3 --enable simd "$@" \
          -o "$out/$mode.wasm"
      done
      node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/mask.wasm" "$out/hand.wasm" "$out/packed.wasm"
      if cmp -s "$out/packed.wasm" "$out/control.wasm"; then
        echo "No packed sentinel rewrite for $engine." >&2
        exit 1
      fi
      if [ "$arch" = arm64 ]; then
        unset AS_SIMD_PACKED_LANE_SENTINEL AS_SIMD_SHARED_MASKS AS_SIMD_MASK_SENTINEL AS_SIMD_PACKED_LANE_COUNT
        set -- --transform ./transform
        if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
        node_modules/.bin/asc "$src/scan.ts" --config none -O3 --enable simd "$@" \
          -o "$out/default.wasm"
        if [ "$engine" = v8 ]; then
          AS_SIMD_PACKED_LANE_SENTINEL=1 AS_SIMD_PACKED_LANE_COUNT=clz node_modules/.bin/asc "$src/scan.ts" \
            --config none -O3 --enable simd "$@" -o "$out/clz.wasm"
          cmp "$out/default.wasm" "$out/clz.wasm"
          node corpora/check.mjs "$out/default.wasm" "$out/packed.wasm"
        else
          cmp "$out/default.wasm" "$out/packed.wasm"
        fi
      fi
    done
    ;;
  measure)
    payload=${3:?input file}
    results=${4:?results directory}
    runner=${5:?Wago runner}
    revision=${6:?Wago revision}
    mkdir -p "$results"
    for size in 1024 65536 1048576; do
      for order in forward reverse; do
        for engine in v8 jsc; do
          case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
          out="$root/$arch-$engine"
          for before in plain control mask hand; do
            set -- "$out/$before.wasm" "$out/packed.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$payload" "$size" 16777216 \
              > "$results/$engine-$size-$before-$order.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch-wago" "$payload" \
          "$order" "$revision" packed-lane-sentinel > "$results/wago-$size-$order.jsonl"
      done
    done
    ;;
  measure-v8)
    payload=${3:?input file}
    results=${4:?results directory}
    out="$root/$arch-v8"
    mkdir -p "$results"
    for tier in default turbofan; do
      flags=
      if [ "$tier" = turbofan ]; then flags=--no-liftoff; fi
      for size in 1024 65536 1048576; do
        for order in forward reverse; do
          for before in plain hand packed; do
            set -- "$out/$before.wasm" "$out/default.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            node $flags corpora/applications/run.mjs "$@" "$payload" "$size" 16777216 \
              > "$results/$tier-$size-$before-$order.jsonl"
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
