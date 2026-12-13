#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=build/constant-byte-dot-scratch
suite=constant-byte-dot-scratch
receipts=$root/inline-scratch-results
case "${1:?build or measure}" in
  build)
    AS_SIMD_CONSTANT_DOT_MODULES="$root" sh corpora/dot/build-constant.sh arm64
    unset AS_SIMD_WORD_SCRATCH
    export AS_SIMD_TARGET=arm64 AS_SIMD_WORD_ARITHMETIC=1
    asc=node_modules/.bin/asc
    for engine in v8 jsc wago; do
      export AS_SIMD_ENGINE="$engine"
      dir=$root/arm64/$engine
      mv "$dir/dot-auto.wasm" "$dir/dot-private.wasm"
      mv "$dir/dot-auto.wat" "$dir/dot-private.wat"
      AS_SIMD_WORD_SCRATCH=expose "$asc" corpora/dot/constant.ts \
        --config none --disable simd --transform ./transform -O3 --exportRuntime -o "$dir/dot-auto.wasm" -t "$dir/dot-auto.wat"
      if cmp -s "$dir/dot-auto.wasm" "$dir/dot-private.wasm"; then
        echo "Expected a scratch-locality change for inline byte dots on $engine." >&2
        exit 1
      fi
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/dot-auto.wasm"
      node corpora/dot/check-constant.mjs "$dir/dot-auto.wasm" "$dir/dot-private.wasm"
      node corpora/stream-order/traps.mjs "$dir/dot-auto.wasm" "$dir/dot-private.wasm"

      live=$root/arm64/live
      "$asc" corpora/dot/constant-live.ts --config none --disable simd --transform ./transform -O3 \
        --exportRuntime -o "$live/dot-private.wasm"
      node corpora/dot/check-constant-live.mjs "$live/dot-0.wasm" "$live/dot-private.wasm"
    done
    ;;
  measure)
    input=${2:?payload}
    wago=${3:?Wago stream runner}
    mkdir -p "$receipts"
    export AS_SIMD_BUFFER_PHASE=0
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir=$root/arm64/$engine
          for profile in private auto-hand; do
            base=auto
            if [ "$profile" = auto-hand ]; then base=hand; fi
            set -- "$dir/dot-$base.wasm" "$dir/dot-private.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 16777216 \
              > "$receipts/arm64-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/arm64/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
          > "$receipts/arm64-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
