#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?arm64 or x64}
out=build/native-threshold-windows/$arch
if [ "$action" = build ]; then
  for engine in v8 jsc; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control tree mask; do
      setting=""
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        tree|mask) setting="${profile}4" ;;
      esac
      (
        unset AS_SIMD_NATIVE_BINARY_MORPHOLOGY
        if [ -n "$setting" ]; then export AS_SIMD_NATIVE_BINARY_MORPHOLOGY="$setting"; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= node_modules/.bin/asc \
          corpora/threshold-windows/kernels.ts --config none --enable simd --exportRuntime -O3 \
          "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      )
    done
    for candidate in tree mask; do
      test "$(awk '/loop .*as-simd-native-windows/{n++} END {print n+0}' "$dir/$candidate.wat")" = 4
    done
    node corpora/threshold-windows/check.mjs "$dir" plain control tree mask
  done
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let s = 0xd91f287b;
writeFileSync(process.argv[2], Uint8Array.from({ length: 65536 }, () => {
  s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
  return s;
}));
NODE
  exit
fi
test "$action" = measure
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
for size in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
      for baseline in plain control; do
        for candidate in tree mask; do
          if [ "$order" = forward ]; then set -- "$baseline" "$candidate"; else set -- "$candidate" "$baseline"; fi
          "$runtime" corpora/applications/run.mjs "$out/$engine/$1.wasm" "$out/$engine/$2.wasm" \
            "$out/input.bin" "$size" 4194304 > "$out/results/$engine-$size-$baseline-$candidate-$order.jsonl"
        done
      done
    done
  done
done
