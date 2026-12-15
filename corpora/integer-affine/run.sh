#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify-default or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_INTEGER_AFFINE_DIR:-build/integer-affine/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
profiles="plain native-control native hand polyfill word-control word word-hand"
# Hold the separately measured qword scheduler fixed in this affine sweep.
export AS_SIMD_I64_PRODUCT=0

if [ "$action" = build ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in $profiles; do
      source=corpora/integer-affine/kernels.ts
      set -- --enable simd --transform ./transform
      affine=0
      optimize=1
      case "$profile" in
        plain) set -- --enable simd ;;
        native) affine=1 ;;
        hand) source=corpora/integer-affine/hand.ts; set -- --enable simd ;;
        word*|polyfill) set -- --disable simd --transform ./transform ;;
      esac
      case "$profile" in
        word) affine=1 ;;
        word-hand) source=corpora/integer-affine/hand.ts ;;
        polyfill) optimize=0 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_INTEGER_AFFINE="$affine" AS_SIMD_OPTIMIZE="$optimize" \
        node_modules/.bin/asc "$source" --config none -O3 --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      case "$profile" in
        word*|polyfill) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
      esac
    done
    node corpora/integer-affine/check.mjs "$dir" $profiles
  done
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
const bytes = new Uint8Array(65536);
let x = 0x31a7f598;
for (let i = 0; i < bytes.length; ++i) {
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  bytes[i] = x;
}
writeFileSync(process.argv[2], bytes);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi

if [ "$action" = verify-default ]; then
  unset AS_SIMD_INTEGER_AFFINE AS_SIMD_OPTIMIZE
  for engine in v8 jsc wago; do
    for profile in native word; do
      if [ "$profile" = native ]; then feature=--enable; else feature=--disable; fi
      built="$out/$engine/default-$profile.wasm"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/integer-affine/kernels.ts \
        --config none -O3 --exportRuntime "$feature" simd --transform ./transform -o "$built"
      cmp "$built" "$out/$engine/$profile.wasm"
    done
  done
  echo "$arch: all six default modules match the benchmark inputs."
  if [ "$arch" = arm64 ]; then
    unset AS_SIMD_TARGET AS_SIMD_ENGINE
    for profile in native word; do
      if [ "$profile" = native ]; then feature=--enable; else feature=--disable; fi
      for setting in current disabled; do
        if [ "$setting" = disabled ]; then export AS_SIMD_INTEGER_AFFINE=0; else unset AS_SIMD_INTEGER_AFFINE; fi
        node_modules/.bin/asc corpora/integer-affine/kernels.ts --config none -O3 --exportRuntime \
          "$feature" simd --transform ./transform -o "$out/portable-$profile-$setting.wasm"
      done
      if cmp -s "$out/portable-$profile-current.wasm" "$out/portable-$profile-disabled.wasm"; then
        echo "The default setting did not affect portable $profile output." >&2
        exit 1
      fi
    done
    echo "Native SIMD and SIMD-free builds both use the rule without a target or engine hint."
  fi
  exit
fi

test "$action" = measure
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
for bytes in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      program=node
      if [ "$engine" = jsc ]; then program=${AS_SIMD_BUN:-bun}; fi
      dir="$out/$engine"
      for pair in plain:native native-control:native hand:native plain:word polyfill:word word-control:word word-hand:word; do
        a=${pair%:*}
        b=${pair#*:}
        if [ "$order" = reverse ]; then set -- "$b" "$a"; else set -- "$a" "$b"; fi
        "$program" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$out/input.bin" "$bytes" 4194304 \
          > "$out/results/$engine-$bytes-$a-$b-$order.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$bytes" "$out/runner/wago" "$out/wago" "$out/input.bin" "$order" "$revision" integer-affine-scale-chains \
      > "$out/results/wago-$bytes-$order.jsonl"
  done
done
