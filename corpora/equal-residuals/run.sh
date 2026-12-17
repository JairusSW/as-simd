#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build, runner, measure or report}
out=${AS_SIMD_EQUAL_RESIDUALS_DIR:-build/equal-residuals/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
sizes=${AS_SIMD_PAIRED_SIZES:-65536 1048576}
fixtures="matched striped dense"

case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control runs; do
        if [ "$profile" = plain ]; then
          set -- --enable simd
        else
          set -- --disable simd --transform ./transform
        fi
        runs=0
        if [ "$profile" = runs ]; then runs=1; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_EQUAL_RUNS="$runs" \
          node_modules/.bin/asc corpora/equal-residuals/index.ts --config none --enable bulk-memory \
          -O3 --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      test "$(rg -c '^ +call .*MultiWordStream[0-9]+Scan$' "$dir/runs.wat")" = 4
      node corpora/uniform-mask-streams/check.mjs --equal "$dir/plain.wasm" "$dir/control.wasm" "$dir/runs.wasm"
    done
    for size in $sizes; do
      for fixture in $fixtures; do
        node corpora/equal-residuals/input.mjs "$out/$fixture-$size.bin" "$size" "$fixture"
      done
    done
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision" ;;
  measure|report)
    export AS_SIMD_INPUT_SPANS=3
    for size in $sizes; do
      for fixture in $fixtures; do
        for phase in ${AS_SIMD_RESIDUAL_PHASES:-0 1}; do
          input="$out/$fixture-$size.bin"
          results="$out/$fixture-$size/phase-$phase"
          if [ "$action" = measure ]; then
            AS_SIMD_PAIRED_INPUT="$input" AS_SIMD_PAIRED_RESULTS="$results" AS_SIMD_PAIRED_PHASE="$phase" \
              AS_SIMD_PAIRED_SIZES="$size" AS_SIMD_PAIRED_BASELINES="plain control" \
              sh corpora/measure-paired-streams.sh "$out" uniform-mask-equal-residuals "$revision" runs
          else
            printf '\n### %s, %s bytes, phase %s\n\n' "$fixture" "$size" "$phase"
            node --input-type=module - "$out" "$results" "$input" "$phase" "$size" <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const [build, results, input, phase, size] = process.argv.slice(2);
reportStreams(results, {
  build, input, inputSpans: 3, bufferPhase: Number(phase), sizes: [Number(size)],
  baselines: ["plain", "control"], candidates: ["runs"], profiles: ["plain", "control", "runs"],
  kernels: ["pcmResidual", "pcmClippedResidual", "byteResidual", "xorResidual"],
});
JS
          fi
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
