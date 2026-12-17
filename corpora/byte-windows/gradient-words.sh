#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
action=${2:?build or measure}
root=${AS_SIMD_GRADIENT_ROOT:-build/gradient-words}
fixture=corpora/byte-windows
source="$root/gradient-fixture.ts"
if [ "$action" = build ]; then
  mkdir -p "$root"
  node "$fixture/gradient-fixture.mjs" "$source"
fi
input=corpora/applications/buffers.ts
suite=rows-gradient-rectangular-words
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
for engine in ${AS_SIMD_GRADIENT_ENGINES:-v8 jsc wago}; do
  case "$engine" in v8|jsc|wago) ;; *) exit 2 ;; esac
  target="$arch-$engine"
  dir="$root/$target"
  case "$action" in
    build)
      mkdir -p "$dir"
      asc=node_modules/.bin/asc
      "$asc" "$source" --config none -O3 --exportRuntime --enable simd -o "$dir/plain.wasm"
      for profile in control words2 words4; do
        width=0
        if [ "$profile" != control ]; then width=${profile#words}; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_GRADIENT="$width" \
          "$asc" "$source" --config none -O3 --exportRuntime --disable simd --transform ./transform \
            -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        if [ "$width" != 0 ]; then
          # ASC can inline the whole helper. In that case the export has one
          # memory guard and distinct fast/tail word stores, with no boxed calls.
          awk '
            function finish() {
              if (kernel && (helper || (guards == 1 && stores >= 4 && calls == 0))) scheduled++;
            }
            /^ \(func / {
              finish();
              kernel = /\/gradient-fixture\/gradient(Gray5x5|Signed7x3|Depth5x3|RGBA5x3) /;
              if (kernel) kernels++;
              helper = guards = stores = calls = 0;
            }
            kernel && /call / { calls++; if (/GradientStream/) helper = 1 }
            kernel && /memory.size/ { guards++ }
            kernel && /i64.store/ { stores++ }
            END { finish(); exit !(kernels == 4 && scheduled == 4) }
          ' "$dir/$profile.wat"
        fi
      done
      node "$fixture/check-native.mjs" --rows-wide "$dir/plain.wasm" "$dir/words2.wasm" "$dir/words4.wasm"
      node "$fixture/check-native.mjs" --rows-wide --large "$dir/plain.wasm" "$dir/words2.wasm" "$dir/words4.wasm"
      ;;
    measure)
      wago=${3:?Wago window runner}
      for phase in 0 1; do
        out="$root/results-$arch-phase$phase"
        mkdir -p "$out"
        export AS_SIMD_BUFFER_PHASE=$phase
        case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
        for size in 65536 1048576; do
          for order in forward reverse; do
            if [ "$engine" = wago ]; then
              AS_SIMD_WINDOW_SUITE="$suite" AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES=1048576 \
                "$wago" "$dir" "$input" "$order" "$revision" plain control words2 words4 > "$out/$target-$order-$size.jsonl"
              continue
            fi
            for baseline in plain control words2; do
              first=$baseline
              second=words4
              if [ "$order" = reverse ]; then first=words4; second=$baseline; fi
              "$runtime" corpora/applications/run.mjs "$dir/$first.wasm" "$dir/$second.wasm" "$input" "$size" 1048576 \
                > "$out/$target-$baseline-to-words4-$order-$size.jsonl"
            done
          done
        done
      done
      ;;
    *) exit 2 ;;
  esac
done
