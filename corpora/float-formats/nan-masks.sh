#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:?target architecture}
action=${2:?build, qualify, runner, measure or report}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
suite=float-formats-nan-masks
baselines="control plain"
candidates="signed float bias"
default_root=build/float-nan-masks/$arch
if [ "${AS_SIMD_NAN_LOCAL:-0}" = 1 ]; then
  suite=float-formats-nan-locals
  baselines="control plain hand local"
  candidates=auto
  default_root=build/float-nan-locals/$arch
fi
root=${AS_SIMD_NAN_MASK_DIR:-$default_root}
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
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FLOAT_NAN_MASK="$mask" AS_SIMD_BF16_ROUND_MASK="$bias" AS_SIMD_FLOAT_NAN_TESTS="$tests" \
          "$asc" "$@"
      }
      for profile in $baselines $candidates; do
        mask=0 bias=0 tests=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          signed) mask=1 ;;
          float|hand) mask=2 ;;
          local) tests=2 ;;
          auto) tests=3 ;;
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
    unset AS_SIMD_FLOAT_NAN_MASK AS_SIMD_BF16_ROUND_MASK AS_SIMD_FLOAT_NAN_TESTS
    for engine in v8 jsc wago; do
      dir="$root/$engine"
      if [ "$suite" = float-formats-nan-locals ]; then
        cmp "$dir/hand.wasm" "$dir/auto.wasm"
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FLOAT_NAN_TESTS=0 node_modules/.bin/asc \
          corpora/float-formats/nan-locals.ts --config none --enable simd -O3 --transform ./transform \
          -o "$dir/normalize-control.wasm"
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
          corpora/float-formats/nan-locals.ts --config none --enable simd -O3 --transform ./transform \
          -o "$dir/normalize-default.wasm"
        node corpora/float-formats/check-nan-locals.mjs "$dir/normalize-control.wasm" "$dir/normalize-default.wasm"
        continue
      fi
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
            AS_SIMD_PAIRED_BASELINES="$baselines" \
            sh corpora/measure-paired-streams.sh "$root" "$suite" "$revision" $candidates
        else
          node --input-type=module - "$root" "$results" "$input" "$phase" "$baselines" "$candidates" <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const [build, results, input, phase, baselineList, candidateList] = process.argv.slice(2);
const baselines = baselineList.split(" ");
const candidates = candidateList.split(" ");
reportStreams(results, {
  build, input, bufferPhase: Number(phase),
  baselines, candidates, profiles: [...baselines, ...candidates],
  sizes: (process.env.AS_SIMD_PAIRED_SIZES ?? "65536 1048576").split(" ").map(Number),
  kernels: ["fp4Encode", "e2m3Encode", "e3m2Encode", "e4m3Encode", "e5m2Encode", "fp16Encode", "bf16Encode"],
});
JS
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
