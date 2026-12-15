#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify or measure}
arch=${2:?arm64 or x64}
out=build/float-reciprocal/$arch
suite=${3:-float-reciprocal}
case "$suite" in
  float-reciprocal) kernels=kernels; hand=hand ;;
  float-reciprocal-runtime)
    kernels=runtime; hand=runtime-hand
    out=build/float-reciprocal-runtime/$arch ;;
  *) exit 2 ;;
esac
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand auto; do
      source=$kernels
      reciprocal=0
      dynamic=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=$hand; set -- ;;
        auto) reciprocal=1; if [ "$kernels" = runtime ]; then dynamic=1; fi ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FLOAT_RECIPROCAL="$reciprocal" \
        AS_SIMD_RUNTIME_RECIPROCAL="$dynamic" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/float-reciprocal/$source.ts" --config none --enable simd \
        --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    if [ "$kernels" = runtime ]; then
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_RUNTIME_RECIPROCAL=1 WAGO_PLUGINS= \
        node_modules/.bin/asc corpora/float-reciprocal/runtime-changing.ts --config none --enable simd \
        -O3 --transform ./transform -o "$dir/changing.wasm"
      node corpora/float-reciprocal/check-runtime.mjs "$dir"
      (
        unset AS_SIMD_RUNTIME_RECIPROCAL
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
          node_modules/.bin/asc corpora/float-reciprocal/runtime.ts --config none --enable simd \
          --exportRuntime -O3 --transform ./transform -o "$dir/default.wasm"
        cmp "$dir/auto.wasm" "$dir/default.wasm"
      )
      continue
    fi
    node_modules/.bin/asc corpora/float-reciprocal/edges.ts --config none --enable simd --exportRuntime -O3 -o "$dir/edge-plain.wasm"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= node_modules/.bin/asc corpora/float-reciprocal/edges.ts \
      --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$dir/edge-auto.wasm"
    node corpora/float-reciprocal/check.mjs "$dir"
    (
      unset AS_SIMD_FLOAT_RECIPROCAL
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= node_modules/.bin/asc corpora/float-reciprocal/kernels.ts --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/auto.wasm" "$dir/default.wasm"
    )
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" "$kernels" <<'NODE'
import { writeFileSync } from "node:fs";
let s = 0xd91f287b;
const bytes = new Uint8Array(65536);
const view = new DataView(bytes.buffer);
for (let off = 0; off < bytes.length; off += 4) {
  s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
  view.setUint32(off, (s & 0x807fffff) | 0x3e800000, true);
}
if (process.argv[3] === "runtime") {
  view.setFloat32(16, -32768, true);
  [256, -1024, 4096, 1].forEach((v, i) => view.setFloat32(32 + i * 4, v, true));
  [1024, -1048576].forEach((v, i) => view.setFloat64(48 + i * 8, v, true));
  view.setFloat64(64, -256, true);
}
writeFileSync(process.argv[2], bytes);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
test "$action" = measure
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
"$out/runner/wago" "$out/wago" "$out/input.bin" check "$revision" "$suite"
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
      "$suite" > "$out/results/wago-$length-$order.jsonl"
  done
done
