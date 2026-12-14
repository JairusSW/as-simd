#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/threshold-meter-words
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:?build or measure}" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain hand control output source; do
        source=threshold-meter
        schedule=0
        set -- --disable simd --transform ./transform
        case "$profile" in
          plain) set -- --enable simd ;;
          hand) source=threshold-meter-words-hand ;;
          output|source) schedule=$profile ;;
        esac
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BIAS_METER="$schedule" \
          node_modules/.bin/asc "corpora/lane-clamp/$source.ts" --config none -O3 --exportRuntime \
            --use HAND=0 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      for profile in output source; do
        if ! awk '
          /^ \(func / {
            target = /BiasMap[0-9]+ \(param/ || /threshold-meter\/(highlightMeter|shadowMeter|pcmGateMeter|pcmFloorMeter) \(param/
            active = 0
          }
          target && /loop .*while-continue/ { active = 1; loads = stores = 0 }
          active && /i64\.load/ { loads++ }
          active && /i64\.store/ { stores++ }
          active && /call .*__new/ { allocates = 1 }
          active && /br(_if)? .*while-continue/ { if (loads == 8 && stores == 8) groups++; active = 0 }
          END { exit !(groups == 4 && !allocates) }
        ' "$dir/$profile.wat"; then
          echo "Expected four packed render and count groups in $dir/$profile.wat" >&2
          exit 1
        fi
      done
      if [ "$engine" = jsc ]; then runtime=bun; else runtime=node; fi
      "$runtime" corpora/lane-clamp/check-threshold-meter.mjs "$out/input.bin" "$dir"/*.wasm
    done
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    AS_SIMD_STREAM_SWEEP_BYTES=131072 "$out/wago-build/wago" "$out/wago" "$out/input.bin" check "$revision" threshold-meter-words
    ;;
  verify-default)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      env -u AS_SIMD_WORD_BIAS_METER AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/lane-clamp/threshold-meter.ts --config none --disable simd -O3 --exportRuntime \
          --use HAND=0 --transform ./transform -o "$dir/default.wasm" -t "$dir/default.wat"
      node corpora/lane-clamp/check-threshold-meter.mjs "$out/input.bin" "$dir/default.wasm"
      if [ "$engine" != wago ]; then
        cmp "$dir/source.wasm" "$dir/default.wasm"
      else
        node --input-type=module - "$dir" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = process.argv[2];
function body(profile, name) {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const start = wat.indexOf(` (func $corpora/lane-clamp/threshold-meter/${name} (`);
  assert.ok(start >= 0, name);
  return wat.slice(start, wat.indexOf("\n )", start));
}
for (const name of ["highlightMeter", "shadowMeter", "pcmGateMeter", "pcmFloorMeter"])
  assert.equal(body("default", name), body(name === "highlightMeter" ? "output" : "source", name), name);
JS
      fi
    done
    AS_SIMD_STREAM_SWEEP_BYTES=131072 "$out/wago-build/wago" "$out/wago" "$out/input.bin" check "$revision" threshold-meter-words
    ;;
  measure)
    mkdir -p "$out/results"
    export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=8388608
    for size in 65536 1048576; do
      for order in forward reverse; do
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out/wago" "$out/input.bin" "$order" \
          "$revision" threshold-meter-words > "$out/results/wago-$order-$size.jsonl"
        for engine in v8 jsc; do
          dir="$out/$engine"
          if [ "$engine" = v8 ]; then runtime=node; else runtime=bun; fi
          for pair in control-source output-source hand-source plain-source; do
            set -- "${pair%-*}" source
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
