#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-swar or measure}
arch=${2:?arm64 or x64}
out=build/morphology-stages/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = verify-swar ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in polyfill swar; do
      optimize=1
      if [ "$profile" = polyfill ]; then optimize=0; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" WAGO_PLUGINS= \
        node_modules/.bin/asc corpora/morphology-stages/index.ts --config none --disable simd \
        --runtime stub --exportRuntime --transform ./transform -O3 -o "$dir/$profile.wasm"
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    done
    node corpora/morphology-stages/check.mjs "$dir" polyfill swar
  done
  exit
fi
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand auto; do
      source=index
      fusion=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        auto) fusion=1 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MORPHOLOGY_STAGES="$fusion" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/morphology-stages/$source.ts" --config none --enable simd \
        --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    node corpora/morphology-stages/check.mjs "$dir"
    if [ "$arch" = x64 ]; then
      (
        unset AS_SIMD_MORPHOLOGY_STAGES
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
          node_modules/.bin/asc corpora/morphology-stages/index.ts --config none --enable simd \
          -O3 --exportRuntime --transform ./transform -o "$dir/default.wasm"
        cmp "$dir/auto.wasm" "$dir/default.wasm"
      )
    fi
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let state = 0x1330ac7f;
const pixels = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
writeFileSync(process.argv[2], pixels);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
test "$action" = measure
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
"$out/runner/wago" "$out/wago" "$out/input.bin" check "$revision" morphology-stages
for length in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
      for baseline in plain control hand; do
        if [ "$order" = forward ]; then set -- "$baseline" auto; else set -- auto "$baseline"; fi
        "$runtime" corpora/applications/run.mjs "$out/$engine/$1.wasm" "$out/$engine/$2.wasm" \
          "$out/input.bin" "$length" 4194304 > "$out/results/$engine-$length-$baseline-auto-$order.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$length" "$out/runner/wago" "$out/wago" "$out/input.bin" "$order" "$revision" \
      morphology-stages > "$out/results/wago-$length-$order.jsonl"
  done
done
