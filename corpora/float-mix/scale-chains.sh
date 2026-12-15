#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_SCALE_CHAINS_DIR:-build/scale-chains/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
profiles="plain native-control hand tile2 tile4 tile8 control word"

if [ "$action" = build ]; then
  asc=node_modules/.bin/asc
  mkdir -p "$out"
  node corpora/float-mix/scale-chains-input.mjs "$out"
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in $profiles; do
      source=corpora/float-mix/scale-chains.ts
      tile=0
      scale=0
      set -- --enable simd --transform ./transform
      case "$profile" in
        plain) set -- --enable simd ;;
        hand) source=corpora/float-mix/scale-chains-hand.ts; set -- --enable simd ;;
        tile*) tile=${profile#tile} ;;
        control) set -- --disable simd --transform ./transform ;;
        word) scale=sample; set -- --disable simd --transform ./transform ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_FLOAT_SCALE="$tile" \
        AS_SIMD_WORD_FLOAT_STREAM=4 AS_SIMD_WORD_FLOAT_SCALE_CHAINS=1 AS_SIMD_WORD_FLOAT_SCALE="$scale" \
        "$asc" "$source" --config none -O3 --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      case "$profile" in
        tile*) test "$(rg -c 'loop .*as-simd-native-float-scale' "$dir/$profile.wat")" -eq 4 ;;
        control|word) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
      esac
    done
    if cmp -s "$dir/control.wasm" "$dir/word.wasm"; then
      echo "No SIMD-free scale chain was fused for $arch/$engine." >&2
      exit 1
    fi
    node corpora/float-mix/check-scale-chains.mjs "$dir" $profiles
  done
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi

test "$action" = measure
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
for fixture in normal mixed wide; do
  input="$out/$fixture.bin"
  sizes="65536 1048576"
  if [ "$fixture" = wide ]; then sizes=1048576; fi
  for size in $sizes; do
    for order in forward reverse; do
      for engine in v8 jsc; do
        program=node
        if [ "$engine" = jsc ]; then program=${AS_SIMD_BUN:-bun}; fi
        dir="$out/$engine"
        for profile in native-control hand tile2 tile4 tile8 control word; do
          baseline=plain
          if [ "$profile" = word ]; then baseline=control; fi
          if [ "$order" = forward ]; then set -- "$baseline" "$profile"; else set -- "$profile" "$baseline"; fi
          "$program" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
            > "$out/results/$engine-$fixture-$size-$profile-$order.jsonl"
        done
      done
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/runner/wago" "$out/wago" "$input" "$order" "$revision" float-formats-scale-chains \
        > "$out/results/wago-$fixture-$size-$order.jsonl"
    done
  done
done
