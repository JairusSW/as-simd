#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=build/guarded-byte-dots
case "$1" in
  build)
    payload=$2
    arch=${3:-x64}
    mkdir -p "$root"
    node --input-type=module - "$payload" "$root" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [input, out] = process.argv.slice(2);
const data = readFileSync(input);
writeFileSync(join(out, "nonnegative.bin"), data.map(byte => byte & 127));
writeFileSync(join(out, "sign-bit.bin"), data.map(byte => byte | 128));
JS
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for pair in relaxed:0 guard:guard; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_STRICT_BYTE_DOTS="${pair#*:}" \
          node_modules/.bin/asc corpora/dot/guarded-weights.ts --config none \
          --enable simd --enable relaxed-simd --exportRuntime -O3 --transform ./transform \
          -o "$dir/dot-${pair%:*}.wasm"
      done
      if cmp -s "$dir/dot-relaxed.wasm" "$dir/dot-guard.wasm"; then
        echo "Expected a runtime byte-dot guard on $engine" >&2
        exit 1
      fi
      node corpora/stream-order/traps.mjs "$dir/dot-relaxed.wasm" "$dir/dot-guard.wasm"
    done
    ;;
  measure)
    out=$2
    wago=$3
    arch=${4:-x64}
    export JSC_useWasmRelaxedSIMD=1
    for input in nonnegative sign-bit; do
      payload="$root/$input.bin"
      mkdir -p "$out/$input"
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          dir="$root/$arch/$engine"
          set -- "$dir/dot-relaxed.wasm" "$dir/dot-guard.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          "$runtime" corpora/applications/run.mjs "$@" "$payload" 65536 33554432 \
            > "$out/$input/$arch-guarded-byte-dots-guard-$runtime-$order-65536.jsonl"
        done
        "$wago" "$root/$arch/wago" "$payload" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 guarded-byte-dots \
          > "$out/$input/$arch-guarded-byte-dots-wago-$order-65536.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
