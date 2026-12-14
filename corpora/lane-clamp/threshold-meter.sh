#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/threshold-meter
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:?build or measure}" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain hand control simd mixed; do
        hand=0
        schedule=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) set --; hand=1 ;;
          simd) schedule=simd ;;
          mixed) schedule=swar ;;
        esac
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_SATURATED_BIAS=0 AS_SIMD_MAP_SATURATED_THRESHOLD="$schedule" \
          node_modules/.bin/asc corpora/lane-clamp/threshold-meter.ts --config none --enable simd -O3 --exportRuntime \
            --use "HAND=$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
      done
      for profile in control simd mixed; do
        if ! awk '
          /loop .*as-simd-fused-reduction-group4$/ { active = 1; loads = stores = 0 }
          active && /v128\.load( |$)/ { loads++ }
          active && /v128\.store( |$)/ { stores++ }
          /br_if .*as-simd-fused-reduction-group4$/ && active {
            if (loads == 4 && stores == 4) verified++
            active = 0
          }
          END { exit !(verified == 4) }
        ' "$dir/$profile.wat"; then
          echo "Expected four loads and four stores per fused group in $dir/$profile.wat" >&2
          exit 1
        fi
      done
      test "$(rg -c 'i64\.mul$' "$dir/mixed.wat")" -ge 4
      if cmp -s "$dir/control.wasm" "$dir/simd.wasm"; then
        echo "Threshold forwarding did not change $engine" >&2
        exit 1
      fi
      if [ "$engine" = jsc ]; then runtime=bun; else runtime=node; fi
      "$runtime" corpora/lane-clamp/check-threshold-meter.mjs "$out/input.bin" "$dir"/*.wasm
    done
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    AS_SIMD_STREAM_SWEEP_BYTES=131072 "$out/wago-build/wago" "$out/wago" "$out/input.bin" check "$revision" threshold-meter
    ;;
  verify-default)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      env -u AS_SIMD_MAP_SATURATED_THRESHOLD AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_SATURATED_BIAS=0 \
        node_modules/.bin/asc corpora/lane-clamp/threshold-meter.ts --config none --enable simd -O3 --exportRuntime \
          --use HAND=0 --transform ./transform -o "$dir/default.wasm" -t "$dir/default.wat"
      node corpora/lane-clamp/check-threshold-meter.mjs "$out/input.bin" "$dir/default.wasm"
      node --input-type=module - "$dir" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = process.argv[2];
const functionBody = (profile, kernel) => {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const start = wat.indexOf(` (func $corpora/lane-clamp/threshold-meter/${kernel} (`);
  assert.ok(start >= 0, kernel);
  return wat.slice(start, wat.indexOf("\n )", start));
};
for (const [kernel, profile] of [
  ["highlightMeter", "control"], ["shadowMeter", "control"],
  ["pcmGateMeter", "simd"], ["pcmFloorMeter", "simd"],
]) assert.equal(functionBody("default", kernel), functionBody(profile, kernel), `${dir}/${kernel}`);
JS
    done
    ;;
  measure)
    mkdir -p "$out/results"
    export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=8388608
    for size in 65536 1048576; do
      for order in forward reverse; do
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out/wago" "$out/input.bin" "$order" \
          "$revision" threshold-meter > "$out/results/wago-$order-$size.jsonl"
        for engine in v8 jsc; do
          dir="$out/$engine"
          if [ "$engine" = v8 ]; then runtime=node; else runtime=bun; fi
          for pair in plain-control control-simd control-mixed hand-mixed simd-mixed; do
            set -- "${pair%-*}" "${pair#*-}"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$out/input.bin" "$size" 8388608 \
              > "$out/results/$engine-$pair-$order-$size.jsonl"
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
