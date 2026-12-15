#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_QWORD_DIR:-build/qword-products/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    mkdir -p "$out/$engine"
    for profile in plain native hand gp mixed disabled default; do
      source=corpora/qword-products/kernels.ts
      set -- --transform ./transform
      schedule=0
      case "$profile" in
        plain) set -- ;;
        hand) source=corpora/qword-products/hand.ts; set -- ;;
        native) schedule=control ;;
        gp|mixed) schedule=$profile ;;
      esac
      (
        if [ "$profile" = default ]; then
          unset AS_SIMD_I64_PRODUCT
        else
          export AS_SIMD_I64_PRODUCT="$schedule"
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
          node_modules/.bin/asc "$source" --config none --enable simd -O3 --exportRuntime "$@" -o "$out/$engine/$profile.wasm"
      )
    done
    node corpora/qword-products/check.mjs "$out/$engine" "$arch" "$engine"
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let state = 0x9371af5d;
const bytes = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
  return state;
});
writeFileSync(process.argv[2], bytes);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi

test "$action" = measure
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
"$out/runner/wago" "$out/wago" "$out/input.bin" check "$revision" qword-products
for length in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
      dir="$out/$engine"
      for pair in plain:gp native:gp hand:gp plain:mixed native:mixed hand:mixed; do
        a=${pair%:*}
        b=${pair#*:}
        if [ "$order" = forward ]; then set -- "$a" "$b"; else set -- "$b" "$a"; fi
        "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$out/input.bin" "$length" 4194304 \
          > "$out/results/$engine-$length-$a-$b-$order.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$length" "$out/runner/wago" "$out/wago" "$out/input.bin" "$order" "$revision" qword-products \
      > "$out/results/wago-$length-$order.jsonl"
  done
done
