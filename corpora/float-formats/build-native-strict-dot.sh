#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats/native-strict-dot
mkdir -p "$out"
for mode in plain control hand ordered4 staged2 staged4 staged8 hand-staged4 thread-control thread-staged4; do
  hand=0
  schedule=$mode
  set -- --transform ./transform
  case "$mode" in
    plain) schedule=0; set -- ;;
    hand) schedule=0; hand=1; set -- ;;
    control) schedule=0 ;;
    hand-staged4) schedule=staged4; hand=1 ;;
    thread-control|thread-staged4)
      set -- "$@" --enable threads --sharedMemory --maximumMemory 64
      schedule=${mode#thread-}
      ;;
  esac
  AS_SIMD_NATIVE_STRICT_DOT="$schedule" node_modules/.bin/asc corpora/float-formats/strict-dot.ts \
    --config none --enable simd -O3 --exportRuntime --use "HAND=$hand" "$@" \
    -o "$out/$mode.wasm" -t "$out/$mode.wat"
  wasm-tools validate --features all,-relaxed-simd "$out/$mode.wasm"
  case "$mode" in
    ordered*|staged*|hand-staged4)
      if [ "$(rg -c 'loop .*as-simd-strict-dot' "$out/$mode.wat")" != 2 ]; then
        echo "Expected grouped FP32 and FP64 bodies for $mode" >&2
        exit 1
      fi
      ;;
  esac
done
node corpora/float-formats/check-strict-dot.mjs "$out/plain.wasm" "$out/control.wasm" "$out/hand.wasm" \
  "$out/ordered4.wasm" "$out/staged2.wasm" "$out/staged4.wasm" "$out/staged8.wasm" "$out/hand-staged4.wasm"
cmp "$out/thread-control.wasm" "$out/thread-staged4.wasm"
