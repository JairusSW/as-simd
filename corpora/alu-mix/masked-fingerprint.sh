#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:?pass arm64 or x64}
mode=${2:?pass build or measure}
suite=masked-mixer
inputSpans=
payload=corpora/applications/buffers.ts
source=corpora/alu-mix/masked-fingerprint.ts
if [ "${AS_SIMD_MASKED_MIXER_RUNTIME:-0}" = 1 ]; then
  suite=masked-mixer-runtime
  source=corpora/alu-mix/masked-runtime-fingerprint.ts
  inputSpans=3
fi
out="build/$suite/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

if [ "$mode" = build ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain hand control vector words; do
      set --
      case "$profile" in
        hand) set -- --use HAND_MIXED=1 ;;
        control|vector|words) set -- --transform ./transform ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MASKED_MIXER="$profile" \
        node_modules/.bin/asc "$source" --config none --enable simd --exportRuntime -O3 \
        "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
    done
    for profile in control vector words; do
      awk '
        /loop .*as-simd-masked-mixer/ { bulk=1 }
        bulk { print }
        /br_if .*as-simd-masked-mixer/ { exit }
      ' "$dir/$profile.wat" > "$dir/$profile-loop.wat"
      rg -q 'i64x2\.mul' "$dir/$profile-loop.wat"
    done
    if rg -q 'i64\.mul' "$dir/control-loop.wat"; then exit 1; fi
    rg -q 'i64\.mul' "$dir/vector-loop.wat"
    rg -q 'i64x2\.extract_lane' "$dir/vector-loop.wat"
    rg -q 'i64\.mul' "$dir/words-loop.wat"
    rg -q 'i64\.load' "$dir/words-loop.wat"
    set -- "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" "$dir/vector.wasm" "$dir/words.wasm"
    if [ "$inputSpans" = 3 ]; then
      node corpora/alu-mix/check-masked-runtime.mjs "$@"
    else
      node corpora/check.mjs "$@"
      node corpora/stream-order/traps.mjs --large-groups "$@"
    fi
  done
elif [ "$mode" = measure ]; then
  wago=${3:?pass the Wago stream runner}
  export AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
  pairs="plain:vector control:vector hand:vector control:words vector:words"
  if [ "$inputSpans" = 3 ]; then pairs="$pairs plain:words hand:words"; fi
  receipts="$out/results"
  if [ "$AS_SIMD_BUFFER_PHASE" != 0 ]; then receipts="$out/results-phase$AS_SIMD_BUFFER_PHASE"; fi
  mkdir -p "$receipts"
  for size in 65536 1048576; do
    for order in forward reverse; do
      for engine in v8 jsc; do
        if [ "$engine" = v8 ]; then runtime=node; else runtime=bun; fi
        for pair in $pairs; do
          before=${pair%:*}; after=${pair#*:}
          first=$before; second=$after
          if [ "$order" = reverse ]; then first=$after; second=$before; fi
          AS_SIMD_INPUT_SPANS="$inputSpans" "$runtime" corpora/applications/run.mjs "$out/$engine/$first.wasm" "$out/$engine/$second.wasm" "$payload" "$size" 4194304 \
            > "$receipts/$arch-$suite-$before-to-$after-$runtime-$order-$size.jsonl"
        done
      done
      node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
        > "$receipts/$arch-$suite-wago-$order-$size-host.json"
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$out/wago" "$payload" "$order" "$revision" "$suite" \
        > "$receipts/$arch-$suite-wago-$order-$size.jsonl"
    done
  done
else
  exit 2
fi
