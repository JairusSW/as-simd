#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:?target architecture}
action=${2:?build, qualify, runner, measure or report}
out=${AS_SIMD_MASK_RUNS_DIR:-build/uniform-mask-streams/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
sizes=${AS_SIMD_PAIRED_SIZES:-65536 1048576}
phases=${AS_SIMD_MASK_RUNS_PHASES:-0 1}
candidates="simd mixed"
baselines="plain control"
fixtures="sparse alternating dense"
suite=uniform-mask-streams
if [ "${AS_SIMD_MASK_RUNS_OUTLINE:-0}" = 1 ]; then
  candidates=outline
  suite=uniform-mask-outline
fi
if [ "${AS_SIMD_MASK_RUNS_PROBES:-0}" = 1 ]; then
  candidates="gate either"
  baselines="plain control outline"
  fixtures="$fixtures left-sparse"
  suite=uniform-mask-probes
fi
if [ "${AS_SIMD_MASK_RUNS_ABSORPTION:-0}" = 1 ]; then
  candidates=absorbing
  baselines="plain control outline"
  fixtures="sparse alternating dense left-sparse left-saturated"
  suite=uniform-mask-absorbing
fi
if [ "${AS_SIMD_MASK_RUNS_SPLIT:-0}" = 1 ]; then
  candidates=split
  baselines="plain control absorbing"
  fixtures="sparse alternating dense left-sparse left-saturated"
  suite=uniform-mask-split
fi
fills=${AS_SIMD_MASK_RUNS_FILLS:-0}
if [ "$fills" = 1 ] || [ "$fills" = split ]; then
  candidates=fill-dispatch
  baselines="plain control split"
  fixtures="sparse alternating dense left-sparse left-saturated right-saturated"
  suite=uniform-mask-fills
  sizes=${AS_SIMD_PAIRED_SIZES:-128 4096 65536 1048576}
  if [ "$fills" = split ]; then
    candidates=fill-split
    baselines="plain control split fill-dispatch"
    suite=uniform-mask-fill-split
  fi
fi
input_fixtures() {
  if [ "$fills" != 0 ] && [ "$1" -lt 1048576 ]; then
    printf '%s\n' dense
  else
    printf '%s\n' "$fixtures"
  fi
}
profiles="$baselines $candidates"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
        mode=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          simd|mixed|outline|gate|either|absorbing|split|fill-dispatch|fill-split) mode=$profile ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MASK_RUNS="$mode" \
          node_modules/.bin/asc corpora/uniform-mask-streams/index.ts --config none --enable simd \
          --enable bulk-memory -O3 --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      set --
      for profile in $profiles; do
        case "$profile" in
          simd|mixed|outline|gate|either|absorbing|split) test "$(rg -c '^ +loop .*as-simd-mask-runs$' "$dir/$profile.wat")" = 7 ;;
        esac
        case "$profile" in
          outline|gate|either|absorbing|split) test "$(rg -c '^ +call .*as-simd-mask-runs' "$dir/$profile.wat")" -ge 7 ;;
        esac
        case "$profile" in
          split) test "$(rg -c '^ +call .*as-simd-mask-dense$' "$dir/$profile.wat")" = 7 ;;
          fill-dispatch|fill-split)
            test "$(rg -c '^ +call .*as-simd-mask-runs-dispatch$' "$dir/$profile.wat")" = 6
            if rg -q 'memory\.copy' "$dir/$profile.wat"; then exit 1; fi
            ;;
        esac
        if [ "$profile" = fill-split ]; then
          test "$(rg -c '^ +call .*as-simd-mask-dense$' "$dir/$profile.wat")" = 6
        fi
        set -- "$@" "$dir/$profile.wasm"
      done
      if [ "$fills" != 0 ]; then set -- --large "$@"; fi
      node corpora/uniform-mask-streams/check.mjs "$@"
    done
    if [ "$fills" = split ]; then node corpora/uniform-mask-streams/qualify.mjs "$out" fill-split; fi
    for size in $sizes; do
      for fixture in $(input_fixtures "$size"); do
        node corpora/uniform-mask-streams/input.mjs "$out/$fixture-$size.bin" "$size" "$fixture"
      done
    done
    ;;
  qualify)
    test "$arch" = x64
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      (
        unset AS_SIMD_MASK_RUNS
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
          corpora/uniform-mask-streams/index.ts --config none --enable simd --enable bulk-memory -O3 --exportRuntime \
          --transform ./transform -o "$dir/default.wasm" -t "$dir/default.wat"
      )
      node corpora/uniform-mask-streams/check.mjs --large "$dir/plain.wasm" "$dir/default.wasm"
    done
    node corpora/uniform-mask-streams/qualify.mjs "$out"
    ;;
  runner)
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure|report)
    export AS_SIMD_INPUT_SPANS=3
    for size in $sizes; do
      for fixture in $(input_fixtures "$size"); do
        for phase in $phases; do
          input="$out/$fixture-$size.bin"
          results="$out/$fixture-$size/phase-$phase"
          if [ "$action" = measure ]; then
            AS_SIMD_PAIRED_INPUT="$input" AS_SIMD_PAIRED_RESULTS="$results" AS_SIMD_PAIRED_PHASE="$phase" \
              AS_SIMD_PAIRED_SIZES="$size" AS_SIMD_PAIRED_BASELINES="$baselines" \
              sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" $candidates
          else
            if [ "$fills" != 0 ]; then
              printf '\n### %s, %s bytes, phase %s\n\n' "$fixture" "$size" "$phase"
            fi
            node --input-type=module - "$out" "$results" "$input" "$phase" "$size" "$baselines" $candidates <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const [build, results, input, phase, size, baselineList, ...candidates] = process.argv.slice(2);
const baselines = baselineList.split(" ");
reportStreams(results, {
  build, input, inputSpans: 3, bufferPhase: Number(phase), sizes: [Number(size)],
  baselines, candidates, profiles: [...baselines, ...candidates],
  kernels: ["bitmapIntersection", "bitmapUnion", "bitmapDifference", "selectBytes", "minBytes", "maxWords", "multiplyWords"],
});
JS
          fi
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
