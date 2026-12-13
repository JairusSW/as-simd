#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?architecture}
action=${2:?build or measure}
root=build/ordered-streams
case "$action" in
  build)
    unset AS_SIMD_GROUPED_STORES
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      compile() {
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
          corpora/applications/buffers.ts --config none --enable simd -O3 --exportRuntime "$@"
      }
      compile -o "$dir/plain.wasm"
      AS_SIMD_ORDERED_STREAMS=0 compile --transform ./transform -o "$dir/control.wasm"
      for width in 4 8 16; do
        AS_SIMD_GROUPED_STORES="ordered$width" compile --transform ./transform \
          -o "$dir/ordered$width.wasm" -t "$dir/ordered$width.wat"
        rg -q 'v128.store offset=48' "$dir/ordered$width.wat"
        wasm-tools validate "$dir/ordered$width.wasm"
      done
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/control.wasm" \
        "$dir/ordered4.wasm" "$dir/ordered8.wasm" "$dir/ordered16.wasm"
    done
    ;;
  build-preset)
    unset AS_SIMD_GROUPED_STORES AS_SIMD_ORDERED_STREAMS
    dir="$root/$arch/preset"
    mkdir -p "$dir"
    for profile in plain hand control auto; do
      source=corpora/applications/index.ts
      set --
      case "$profile" in
        hand) source=corpora/handwritten/index.ts ;;
        control|auto) set -- --transform ./transform ;;
      esac
      (
        if [ "$profile" = auto ]; then export AS_SIMD_ORDERED_STREAMS=1; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=jsc node_modules/.bin/asc "$source" --config none \
          --enable simd -O3 --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      )
    done
    test "$(rg -c 'loop \$[^ ]*-as-simd-ordered-stream$' "$dir/auto.wat")" -eq 4
    node --input-type=module - "$dir" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = process.argv[2];
const functions = profile => new Map([...readFileSync(`${dir}/${profile}.wat`, "utf8")
  .matchAll(/^ \(func (\$\S+) ([\s\S]*?)^ \)/gm)].map(([, name, body]) => [name, body]));
const control = functions("control");
const auto = functions("auto");
assert.equal(auto.size, control.size);
const changed = [...auto].filter(([name, body]) => control.get(name) !== body)
  .map(([name]) => name.split("/").at(-1)).sort();
assert.deepEqual(changed, ["bitmapDifference", "lumaBlend", "pcmMix", "pcmResidual"]);
JS
    node corpora/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" "$dir/auto.wasm"
    node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm"
    ;;
  measure-preset)
    input=${3:?payload}
    export AS_SIMD_BUFFER_PHASE=0
    results="$root/results/$arch/preset"
    dir="$root/$arch/preset"
    mkdir -p "$results"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for baseline in plain hand control; do
          if [ "$order" = forward ]; then set -- "$baseline" auto; else set -- auto "$baseline"; fi
          bun corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
            > "$results/$baseline-$order-$size.jsonl"
        done
      done
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    export AS_SIMD_BUFFER_PHASE=0
    results="$root/results/$arch"
    mkdir -p "$results"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          for profile in plain ordered4 ordered8 ordered16; do
            if [ "$order" = forward ]; then set -- control "$profile"; else set -- "$profile" control; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
              > "$results/$engine-$profile-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 ordered-streams > "$results/wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
