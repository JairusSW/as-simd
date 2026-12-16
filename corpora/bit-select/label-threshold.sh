#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, modules, or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_LABEL_DIR:-build/label-threshold/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
asc=node_modules/.bin/asc

case "$action" in
  build|modules)
    mkdir -p "$out"
    if [ ! -s "$out/input.bin" ]; then
      git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$out/input.bin"
    fi
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto polyfill swar-control swar; do
        set -- --enable simd
        optimize=1
        fold=1
        case "$profile" in
          hand) set -- "$@" --use HANDWRITTEN=1 ;;
          control) fold=0; set -- "$@" --transform ./transform ;;
          auto) set -- "$@" --transform ./transform ;;
          polyfill) optimize=0; set -- --disable simd --transform ./transform ;;
          swar-control) fold=0; set -- --disable simd --transform ./transform ;;
          swar) set -- --disable simd --transform ./transform ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_SELECTED_LABEL_THRESHOLD="$fold" "$asc" corpora/bit-select/label-threshold.ts \
          --config none -O3 --exportRuntime "$@" -o "$dir/$profile.wasm"
      done
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" \
        "$dir/auto.wasm" "$dir/polyfill.wasm" "$dir/swar-control.wasm" "$dir/swar.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/auto.wasm" "$dir/swar.wasm"
      for profile in polyfill swar-control swar; do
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
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$results" AS_SIMD_PAIRED_BASELINES='plain control hand' \
        sh corpora/measure-paired-streams.sh "$out" label-threshold "$revision" auto
      export AS_SIMD_BUFFER_PHASE="$phase"
      for engine in v8 jsc; do
        runtime=node
        if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
        for size in 65536 1048576; do
          for baseline in plain polyfill swar-control; do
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
