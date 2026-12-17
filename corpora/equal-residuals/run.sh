#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build, runner, measure, report, qualify or qualify-indexed}
out=${AS_SIMD_EQUAL_RESIDUALS_DIR:-build/equal-residuals/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
sizes=${AS_SIMD_PAIRED_SIZES:-65536 1048576}
fixtures="matched striped dense"
mixed=${AS_SIMD_EQUAL_RESIDUALS_MIXED:-0}
saturation=${AS_SIMD_EQUAL_RESIDUALS_SATURATION:-0}
candidate=runs
baselines="plain control"
suite=uniform-mask-equal-residuals
if [ "$mixed" = 1 ]; then
  candidate=mixed
  baselines="plain native runs"
  suite=uniform-mask-mixed-residuals
fi
if [ "$saturation" = 1 ]; then
  test "$arch" = x64
  test "$mixed" = 0
  baselines="plain control prior"
  suite=uniform-mask-saturated-residuals
fi
profiles="$baselines $candidate"

case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      set --
      for profile in $profiles; do
        if [ "$profile" = prior ]; then
          tar -xOzf corpora/equal-residuals/results/ryzen-equal-residuals.tar.gz "./swar/x64/$engine/runs.wasm" > "$dir/prior.wasm"
          set -- "$@" "$dir/prior.wasm"
          continue
        fi
        simd=--disable
        runs=0
        masks=0
        case "$profile" in
          runs) runs=1 ;;
          plain|native|mixed) simd=--enable ;;
        esac
        if [ "$profile" = mixed ]; then masks=equal-residual; fi
        transform=--transform
        transform_path=./transform
        if [ "$profile" = plain ]; then unset transform transform_path; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_EQUAL_RUNS="$runs" \
          AS_SIMD_MASK_RUNS="$masks" \
          node_modules/.bin/asc corpora/equal-residuals/index.ts --config none --enable bulk-memory \
          -O3 --exportRuntime "$simd" simd ${transform:+"$transform"} ${transform_path:+"$transform_path"} \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$simd" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
        set -- "$@" "$dir/$profile.wasm"
      done
      test "$(rg -c '^ +call .*(MultiWordStream|SatStream)[0-9]+Scan$' "$dir/runs.wat")" = 4
      if [ "$mixed" = 1 ]; then
        test "$(rg -c '^ +call .*as-simd-mask-runs-dispatch$' "$dir/mixed.wat")" = 4
        set -- --large "$@"
      fi
      node corpora/uniform-mask-streams/check.mjs --equal "$@"
    done
    for size in $sizes; do
      for fixture in $fixtures; do
        node corpora/equal-residuals/input.mjs "$out/$fixture-$size.bin" "$size" "$fixture"
      done
    done
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision" ;;
  qualify-indexed)
    test "$arch" = x64
    source=corpora/equal-residuals/saturated-indexed.ts
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      node_modules/.bin/asc "$source" --config none --enable bulk-memory --enable simd \
        -O3 --exportRuntime -o "$dir/indexed-plain.wasm"
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_EQUAL_RUNS=1 \
        node_modules/.bin/asc "$source" --config none --enable bulk-memory --disable simd --transform ./transform \
        -O3 --exportRuntime -o "$dir/indexed-runs.wasm" -t "$dir/indexed-runs.wat"
      test "$(rg -c '^ +call .*IndexedSatStream[0-9]+Scan$' "$dir/indexed-runs.wat")" = 4
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/indexed-runs.wasm"
      node corpora/uniform-mask-streams/check.mjs --equal "$dir/indexed-plain.wasm" "$dir/indexed-runs.wasm"
    done
    ;;
  qualify)
    test "$arch" = x64
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      (
        unset AS_SIMD_WORD_EQUAL_RUNS
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/equal-residuals/index.ts \
          --config none --enable bulk-memory --disable simd --transform ./transform \
          -O3 --exportRuntime -o "$dir/default.wasm" -t "$dir/default.wat"
      )
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/default.wasm"
      scanners=2
      if [ "$engine" = wago ]; then scanners=1; fi
      test "$(rg -c '^ +call .*(MultiWordStream|SatStream)[0-9]+Scan$' "$dir/default.wat")" = "$scanners"
      node corpora/uniform-mask-streams/check.mjs --equal "$dir/plain.wasm" "$dir/default.wasm"
    done
    node corpora/equal-residuals/qualify.mjs "$out"
    ;;
  measure|report)
    export AS_SIMD_INPUT_SPANS=3
    for size in $sizes; do
      for fixture in $fixtures; do
        for phase in ${AS_SIMD_RESIDUAL_PHASES:-0 1}; do
          input="$out/$fixture-$size.bin"
          results="$out/$fixture-$size/phase-$phase"
          if [ "$action" = measure ]; then
            AS_SIMD_PAIRED_INPUT="$input" AS_SIMD_PAIRED_RESULTS="$results" AS_SIMD_PAIRED_PHASE="$phase" \
              AS_SIMD_PAIRED_SIZES="$size" AS_SIMD_PAIRED_BASELINES="$baselines" \
              sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" "$candidate"
          else
            printf '\n### %s, %s bytes, phase %s\n\n' "$fixture" "$size" "$phase"
            node --input-type=module - "$out" "$results" "$input" "$phase" "$size" "$baselines" "$candidate" <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const [build, results, input, phase, size, baselineList, candidate] = process.argv.slice(2);
const baselines = baselineList.split(" ");
reportStreams(results, {
  build, input, inputSpans: 3, bufferPhase: Number(phase), sizes: [Number(size)],
  baselines, candidates: [candidate], profiles: [...baselines, candidate],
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
