#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:?target architecture}
action=${2:?build, qualify, runner, measure or report}
root=${AS_SIMD_NAN_MASK_DIR:-build/float-nan-masks/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
candidates="signed float bias"
case "$action" in
  build)
    asc=node_modules/.bin/asc
    mkdir -p "$root"
    node corpora/float-formats/input.mjs "$root/finite.bin" nan-masks-finite
    node corpora/float-formats/input.mjs "$root/nonfinite.bin" nan-masks-nonfinite
    for engine in ${AS_SIMD_NAN_CHECK_ENGINES:-v8 jsc wago}; do
      dir="$root/$engine"
      mkdir -p "$dir"
      compile() {
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FLOAT_NAN_MASK="$mask" AS_SIMD_BF16_ROUND_MASK="$bias" \
          "$asc" "$@"
      }
      for profile in plain control $candidates; do
        mask=0 bias=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          signed) mask=1 ;;
          float) mask=2 ;;
          bias) mask=2; bias=1 ;;
        esac
        compile corpora/float-formats/bench-nan-masks.ts --config none --enable simd -O3 --exportRuntime "$@" \
          -o "$dir/$profile.wasm"
        if [ "$profile" != plain ] && [ "${AS_SIMD_NAN_BENCH_ONLY:-0}" != 1 ]; then
          compile corpora/float-formats/index.ts --config none --enable simd -O3 --exportRuntime "$@" \
            -o "$dir/check-$profile.wasm"
        fi
      done
      if [ "${AS_SIMD_NAN_BENCH_ONLY:-0}" != 1 ]; then
        node corpora/float-formats/check.mjs "$dir/"check-*.wasm
      fi
    done
    ;;
  qualify)
    test "$arch" = x64
    unset AS_SIMD_FLOAT_NAN_MASK AS_SIMD_BF16_ROUND_MASK
    for engine in v8 jsc wago; do
      dir="$root/$engine"
      expected=float
      if [ "$engine" = wago ]; then expected=bias; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
        corpora/float-formats/bench-nan-masks.ts --config none --enable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/$expected.wasm" "$dir/default.wasm"
    done
    ;;
  runner)
    sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure|report)
    for fixture in finite nonfinite; do
      for phase in 0 1; do
        input="$root/$fixture.bin"
        results="$root/$fixture/phase-$phase"
        if [ "$action" = measure ]; then
          AS_SIMD_PAIRED_INPUT="$input" AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$results" \
            AS_SIMD_PAIRED_BASELINES="control plain" \
            sh corpora/measure-paired-streams.sh "$root" float-formats-nan-masks "$revision" $candidates
        else
          node --input-type=module - "$root" "$results" "$input" "$phase" <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const [build, results, input, phase] = process.argv.slice(2);
reportStreams(results, {
  build, input, bufferPhase: Number(phase),
  baselines: ["control", "plain"], candidates: ["signed", "float", "bias"],
  profiles: ["plain", "control", "signed", "float", "bias"],
  kernels: ["fp4Encode", "e2m3Encode", "e3m2Encode", "e4m3Encode", "e5m2Encode", "fp16Encode", "bf16Encode"],
});
JS
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
