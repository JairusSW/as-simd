#!/bin/sh
set -eu
arch=${1:?target architecture}
payload=${2:?input file}
out=${3:?receipt directory}
wago=${4:?Wago runner}
length=${5:-65536}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
root="build/corpora/broadcast-shift/$arch"
mkdir -p "$out"
for order in forward reverse; do
  for runtime in node bun; do
    engine=v8
    if [ "$runtime" = bun ]; then engine=jsc; fi
    for against in native polyfill unfused; do
      set -- "$root/$engine/$against.wasm" "$root/$engine/fused.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runtime" corpora/applications/run.mjs "$@" "$payload" "$length" 16777216 \
        > "$out/broadcast-shift-$arch-$against-$runtime-$order-$length.jsonl"
    done
  done
  node --input-type=module -e '
    import { hostSnapshot } from "./corpora/host-snapshot.mjs";
    const { engine, node, v8, runtimeFlags, ...host } = hostSnapshot();
    console.log(JSON.stringify(host));
  ' > "$out/broadcast-shift-$arch-fused-wago-$order-$length-host.json"
  AS_SIMD_STREAM_SWEEP_BYTES="$length" "$wago" "$root/wago" "$payload" "$order" "$revision" broadcast-multiply-shifts \
    > "$out/broadcast-shift-$arch-fused-wago-$order-$length.jsonl"
done
