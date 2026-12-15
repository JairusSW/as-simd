#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
suite=${2:-saturated-threshold}
source=$suite
corpus=corpora/lane-clamp
out="build/$suite"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
bun=${AS_SIMD_BUN:-bun}
profiles="plain hand native swar-control swar-hand swar"
pairs="plain-native swar-control:swar plain-swar"
case "$suite" in
  saturated-threshold|difference-gates) ;;
  clip-gates) profiles="$profiles control"; pairs="$pairs control-native hand-native" ;;
  narrow-masks) profiles="$profiles control fold"; pairs="$pairs control-native hand-native fold-native" ;;
  quantize-affine) corpus=corpora/pixels; profiles="$profiles control"; pairs="$pairs control-native hand-native" ;;
  conditional-gates) profiles="plain swar-control swar"; pairs="swar-control:swar plain-swar" ;;
  saturated-bias) profiles="$profiles control"; pairs="$pairs control-native hand-native" ;;
  saturated-bias-map)
    source=saturated-bias
    profiles="$profiles swar-one"
    pairs="$pairs swar-hand:swar swar-one:swar"
    ;;
  *) exit 2 ;;
esac
if [ "${1:-}" != measure-wago ]; then
  command -v "$bun" >/dev/null || {
    echo "Bun is required for the JavaScriptCore comparisons. Set AS_SIMD_BUN to its executable." >&2
    exit 127
  }
fi
case "${1:?build or measure}" in
  build)
    if [ "$suite" = conditional-gates ]; then
      mkdir -p "$out"
      node transform/__tests__/conditional-stores.test.mjs
      node corpora/lane-clamp/check-saturated-threshold.mjs "$out/input.bin"
    fi
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
        hand=0
        rule=1
        set -- --enable simd --transform ./transform
        case "$profile" in
          plain) set -- --enable simd ;;
          hand)
            hand=1
            if [ "$suite" = difference-gates ]; then set -- --enable simd --transform ./transform; fi
            ;;
          swar*) set -- --disable simd --transform ./transform ;;
        esac
        case "$profile" in
          control|swar-control) rule=0 ;;
          swar-hand) hand=1 ;;
        esac
        threshold_rule=1
        extrema_rule=1
        narrow_masks_rule=1
        narrow_mask_locals=1
        affine_rule=1
        bias_rule=0
        map_width=0
        case "$suite" in
          saturated-threshold|difference-gates) threshold_rule=$rule ;;
          clip-gates) extrema_rule=$rule; threshold_rule=$rule ;;
          narrow-masks)
            narrow_masks_rule=$rule
            if [ "$profile" = fold ]; then narrow_mask_locals=0; fi
            ;;
          quantize-affine) affine_rule=$rule ;;
          saturated-bias) bias_rule=$rule ;;
          saturated-bias-map)
            bias_rule=1
            case "$profile" in
              swar) map_width=4 ;;
              swar-one) map_width=1 ;;
            esac
            ;;
        esac
        if [ "$suite" = conditional-gates ]; then
          export AS_SIMD_WORD_CONDITIONAL_STORES="$rule" AS_SIMD_WORD_CONDITIONAL_LOCALS="$rule"
        else
          set -- --use "HAND=$hand" "$@"
        fi
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_SATURATED_THRESHOLD="$threshold_rule" \
          AS_SIMD_EXTREMA_THRESHOLD="$extrema_rule" \
          AS_SIMD_NARROW_MASKS="$narrow_masks_rule" \
          AS_SIMD_NARROW_MASK_LOCALS="$narrow_mask_locals" \
          AS_SIMD_FLOAT_AFFINE_CLAMP="$affine_rule" \
          AS_SIMD_SATURATED_BIAS="$bias_rule" AS_SIMD_WORD_BIAS_MAP="$map_width" \
          node_modules/.bin/asc "$corpus/$source.ts" --config none -O3 --exportRuntime \
            "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        case "$profile" in
          swar*) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
          *) wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm" ;;
        esac
      done
      if [ "$suite" = conditional-gates ]; then
        if cmp -s "$dir/swar.wasm" "$dir/swar-control.wasm"; then
          echo "Expected conditional word stores to change the $engine module" >&2
          exit 1
        fi
        continue
      fi
      if [ "$suite" = saturated-threshold ] || [ "$suite" = difference-gates ]; then
        if rg -q 'x(8|16)\.(add|sub)_sat' "$dir/native.wat"; then
          echo "Unexpected saturating arithmetic in $dir/native.wat" >&2
          exit 1
        fi
        cmp "$dir/native.wasm" "$dir/hand.wasm"
        cmp "$dir/swar.wasm" "$dir/swar-hand.wasm"
      elif [ "$suite" = clip-gates ] || [ "$suite" = narrow-masks ] || [ "$suite" = quantize-affine ]; then
        removed='x(8|16|32)\.((min|max)_[su]|(add|sub)_sat)'
        if [ "$suite" = narrow-masks ]; then removed='x(8|16|32)\.(narrow|extend_)'; fi
        if [ "$suite" = quantize-affine ]; then removed='f32x4\.(min|max)'; fi
        if rg -q "$removed" "$dir/native.wat"; then
          echo "Unexpected unfused lanes in $dir/native.wat" >&2
          exit 1
        fi
        if cmp -s "$dir/control.wasm" "$dir/native.wasm" || cmp -s "$dir/swar-control.wasm" "$dir/swar.wasm"; then
          echo "Expected $suite lowering to change both builds for $engine" >&2
          exit 1
        fi
        cmp "$dir/native.wasm" "$dir/hand.wasm"
        cmp "$dir/swar.wasm" "$dir/swar-hand.wasm"
      elif [ "$suite" = saturated-bias ]; then
        test "$(rg -c 'loop .*as-simd-fused-map$' "$dir/native.wat")" -eq 2
        if cmp -s "$dir/control.wasm" "$dir/native.wasm" || cmp -s "$dir/swar-control.wasm" "$dir/swar.wasm"; then
          echo "Expected saturated-bias lowering to change both builds for $engine" >&2
          exit 1
        fi
        node --input-type=module - "$dir" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = process.argv[2];
function body(profile, name) {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const start = wat.indexOf(` (func $corpora/lane-clamp/saturated-bias/${name} (`);
  assert.ok(start >= 0, name);
  return wat.slice(start, wat.indexOf("\n )", start));
}
for (const name of ["blackLevel", "pcmOffset"]) {
  assert.equal(body("native", name), body("hand", name), name);
  assert.equal(body("swar", name), body("swar-hand", name), name);
}
JS
      else
        env -u AS_SIMD_WORD_BIAS_MAP AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
          AS_SIMD_SATURATED_THRESHOLD=1 AS_SIMD_SATURATED_BIAS=1 \
          node_modules/.bin/asc "corpora/lane-clamp/$source.ts" --config none --disable simd -O3 --exportRuntime \
            --use HAND=0 --transform ./transform -o "$dir/default.wasm"
        cmp "$dir/default.wasm" "$dir/swar.wasm"
        for profile in swar swar-one; do
          group=4
          if [ "$profile" = swar-one ]; then group=1; fi
          if ! awk -v perGroup="$((2 * group))" '
            /^ \(func / {
              candidate = /BiasMap[0-9]+ \(param/ || /saturated-bias\/(exposureBias|pcmDcRecovery) \(param/
              fast = 0
            }
            candidate && /loop .*while-continue\|0$/ { fast = 1; loads = stores = 0 }
            fast && /i64\.load/ { loads++ }
            fast && /i64\.store/ { stores++ }
            fast && /call .*__new/ { allocates = 1 }
            fast && /br(_if)? .*while-continue\|0$/ {
              if (loads == perGroup && stores == perGroup) loops++
              fast = 0
            }
            END { exit !(loops == 2 && !allocates) }
          ' "$dir/$profile.wat"; then
            echo "Expected two allocation-free packed bias loops in $dir/$profile.wat" >&2
            exit 1
          fi
        done
      fi
      if [ "$engine" = jsc ]; then runtime=$bun; else runtime=node; fi
      "$runtime" "$corpus/check-$source.mjs" "$out/input.bin" "$dir"/*.wasm
    done
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    AS_SIMD_STREAM_SWEEP_BYTES=131072 "$out/wago-build/wago" "$out/wago" "$out/input.bin" check "$revision" "$suite"
    ;;
  measure|measure-wago)
    mode=$1
    mkdir -p "$out/results"
    export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=8388608
    for size in 65536 1048576; do
      for order in forward reverse; do
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out/wago" "$out/input.bin" "$order" \
          "$revision" "$suite" > "$out/results/wago-$order-$size.jsonl"
        if [ "$mode" = measure-wago ]; then continue; fi
        for engine in v8 jsc; do
          dir="$out/$engine"
          if [ "$engine" = v8 ]; then runtime=node; else runtime=$bun; fi
          for pair in $pairs; do
            case "$pair" in
              plain-native) set -- plain native ;;
              swar-control:swar) set -- swar-control swar ;;
              swar-hand:swar|swar-one:swar) set -- "${pair%:*}" swar ;;
              plain-swar) set -- plain swar ;;
              control-native|hand-native|fold-native) set -- "${pair%-*}" native ;;
            esac
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$out/input.bin" "$size" 8388608 \
              > "$out/results/$engine-${pair%:*}-$order-$size.jsonl"
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
