#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify or measure}
arch=${2:?arm64 or x64}
out=build/window-fanout/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand auto; do
      hand=0
      fanout=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) hand=1; set -- ;;
        auto) fanout=1 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MAP_FORWARD_WINDOW=register8-large \
        AS_SIMD_MAP_WINDOW_FANOUT="$fanout" WAGO_PLUGINS= node_modules/.bin/asc corpora/window-fanout/kernels.ts \
        --config none --enable simd --exportRuntime --use "HAND=$hand" -O3 "$@" \
        -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    done
    test "$(awk '/loop .*as-simd-forward-window-outputs-8/{n++} END {print n+0}' "$dir/auto.wat")" = 3
    test "$(awk '/loop .*as-simd-forward-window-8/{n++} END {print n+0}' "$dir/control.wat")" = 3
    if [ "$action" = verify ]; then
      (
        unset AS_SIMD_MAP_FORWARD_WINDOW AS_SIMD_MAP_WINDOW_FANOUT
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= node_modules/.bin/asc corpora/window-fanout/kernels.ts \
          --config none --enable simd --exportRuntime --use "HAND=0" -O3 --transform ./transform -o "$dir/default.wasm"
        cmp "$dir/auto.wasm" "$dir/default.wasm"
        if [ "$arch" = x64 ]; then
          for mode in 0 default; do
            if [ "$mode" = 0 ]; then export AS_SIMD_MAP_FORWARD_WINDOW=0; else unset AS_SIMD_MAP_FORWARD_WINDOW; fi
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= node_modules/.bin/asc \
              corpora/map-fanout/forward-windows.ts --config none --enable simd --exportRuntime --use "HAND=0" \
              -O3 --transform ./transform -o "$dir/single-$mode.wasm"
          done
          cmp "$dir/single-0.wasm" "$dir/single-default.wasm"
        fi
      )
    fi
    node corpora/window-fanout/check.mjs "$dir"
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
test "$action" = measure
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
"$out/runner/wago" "$out/wago" "$out/input.bin" check "$revision" window-fanout
for length in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
      for baseline in plain control hand; do
        if [ "$order" = forward ]; then set -- "$baseline" auto; else set -- auto "$baseline"; fi
        "$runtime" corpora/applications/run.mjs "$out/$engine/$1.wasm" "$out/$engine/$2.wasm" \
          "$out/input.bin" "$length" 4194304 3 > "$out/results/$engine-$length-$baseline-auto-$order.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$length" "$out/runner/wago" "$out/wago" "$out/input.bin" "$order" "$revision" \
      window-fanout > "$out/results/wago-$length-$order.jsonl"
  done
done
