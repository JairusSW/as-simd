#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-default, measure or measure-wago}
arch=${2:?arm64 or x64}
out=build/threshold-windows/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain polyfill control auto; do
      width=0
      simd=--disable
      set -- --transform ./transform
      case "$profile" in
        plain) simd=--enable; set -- ;;
        auto) width=4; if [ "$engine" = wago ]; then width=2; fi ;;
      esac
      optimize=1
      if [ "$profile" = polyfill ]; then optimize=0; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BINARY_MORPHOLOGY="$width" \
        AS_SIMD_OPTIMIZE="$optimize" WAGO_PLUGINS= node_modules/.bin/asc corpora/threshold-windows/kernels.ts \
        --config none "$simd" simd --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      if [ "$simd" = --disable ]; then
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
      fi
    done
    node corpora/threshold-windows/check.mjs "$dir"
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let s = 0xd91f287b;
writeFileSync(process.argv[2], Uint8Array.from({ length: 65536 }, () => {
  s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
  return s;
}));
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
if [ "$action" = verify-default ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    expected=auto
    if [ "$arch" = x64 ] && [ "$engine" = wago ]; then expected=control; fi
    (
      unset AS_SIMD_WORD_BINARY_MORPHOLOGY AS_SIMD_OPTIMIZE
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= node_modules/.bin/asc \
        corpora/threshold-windows/kernels.ts --config none --disable simd --exportRuntime -O3 \
        --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/$expected.wasm" "$dir/default.wasm"
    )
  done
  exit
fi
case "$action" in
  measure) engines="v8 jsc" ;;
  measure-wago) engines="" ;;
  *) exit 2 ;;
esac
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
wago=0
if [ "$action" = measure-wago ]; then
  "$out/runner/wago" "$out/wago" "$out/input.bin" check "$revision" threshold-windows
  wago=1
elif [ "${AS_SIMD_SKIP_WAGO:-0}" = 0 ] &&
  "$out/runner/wago" "$out/wago" "$out/input.bin" check "$revision" threshold-windows; then
  wago=1
fi
for length in 65536 1048576; do
  for order in forward reverse; do
    for engine in $engines; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
      for baseline in plain polyfill control; do
        if [ "$order" = forward ]; then set -- "$baseline" auto; else set -- auto "$baseline"; fi
        "$runtime" corpora/applications/run.mjs "$out/$engine/$1.wasm" "$out/$engine/$2.wasm" \
          "$out/input.bin" "$length" 4194304 > "$out/results/$engine-$length-$baseline-auto-$order.jsonl"
      done
    done
    if [ "$wago" = 1 ]; then
      AS_SIMD_STREAM_SWEEP_BYTES="$length" "$out/runner/wago" "$out/wago" "$out/input.bin" "$order" "$revision" \
        threshold-windows > "$out/results/wago-$length-$order.jsonl"
    fi
  done
done
