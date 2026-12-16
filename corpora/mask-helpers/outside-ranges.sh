#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, modules, or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_OUTSIDE_DIR:-"build/outside-ranges/$arch"}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  build|modules)
    if [ "$action" = build ]; then
      npm run build:transform
      node corpora/mask-helpers/range-scratch.mjs
    fi
    mkdir -p "$out"
    git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$out/input.bin"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto swar-control swar; do
        set -- --enable simd
        fuse=0
        case "$profile" in
          hand) set -- "$@" --use HAND_RANGE=1 ;;
          control) set -- "$@" --transform ./transform ;;
          auto) fuse=1; set -- "$@" --transform ./transform ;;
          swar-control) set -- --disable simd --transform ./transform ;;
          swar) fuse=1; set -- --disable simd --transform ./transform ;;
        esac
        if [ "$profile" != hand ]; then set -- "$@" --use HAND_RANGE=0; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_VECTOR_RANGES="$fuse" \
          AS_SIMD_UNSIGNED_RANGES="$fuse" AS_SIMD_WORD_RANGES="$fuse" AS_SIMD_GENERAL_WORD_RANGES=1 \
          AS_SIMD_RANGE_POPCOUNT=1 node_modules/.bin/asc corpora/mask-helpers/outside-ranges.ts \
          --config none -O3 --exportRuntime "$@" -o "$dir/$profile.wasm"
      done
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" \
        "$dir/auto.wasm" "$dir/swar-control.wasm" "$dir/swar.wasm"
      for profile in swar-control swar; do
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
      done
    done
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    for phase in 0 1; do
      results="$out/phase-$phase"
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$results" \
        sh corpora/measure-paired-streams.sh "$out" outside-ranges "$revision" auto
      export AS_SIMD_BUFFER_PHASE="$phase"
      for engine in v8 jsc; do
        runtime=node
        if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
        for size in 65536 1048576; do
          for baseline in plain swar-control; do
            for order in forward reverse; do
              set -- "$out/$engine/$baseline.wasm" "$out/$engine/swar.wasm"
              if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
              "$runtime" corpora/applications/run.mjs "$@" "$out/input.bin" "$size" 4194304 \
                > "$results/$engine-$size-$baseline-swar-$order.jsonl"
            done
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
