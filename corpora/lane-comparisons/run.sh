#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/lane-comparisons
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:?build, verify, measure, or report}" in
  build)
    for engine in v8 jsc wago; do
      mkdir -p "$out/$engine"
      for profile in plain control auto; do
        set -- --transform ./transform
        unset AS_SIMD_LANE_COMPARISONS
        case "$profile" in
          plain) set -- ;;
          control) export AS_SIMD_LANE_COMPARISONS=0 ;;
        esac
        AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/lane-comparisons/index.ts --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$out/$engine/$profile.wasm" -t "$out/$engine/$profile.wat"
      done
    done
    node corpora/float-formats/input.mjs "$out/input.bin" fp8-convert
    if [ ! -x "$out/runner/wago" ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  verify)
    node corpora/lane-comparisons/check.mjs "$out"/v8/*.wasm "$out"/jsc/*.wasm "$out"/wago/*.wasm
    ;;
  measure)
    AS_SIMD_PAIRED_BASELINES="plain control" \
      sh corpora/measure-paired-streams.sh "$out" lane-comparisons "$revision" auto
    ;;
  report)
    node --input-type=module - "$out" <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const build = process.argv[2];
reportStreams(build + "/results", {
  build,
  baselines: ["plain", "control"], candidates: ["auto"], profiles: ["plain", "control", "auto"],
  kernels: ["halfRange", "supplementaryRange", "pcmNonnegative"],
});
JS
    ;;
  *) exit 2 ;;
esac
