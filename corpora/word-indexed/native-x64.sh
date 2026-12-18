#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_NATIVE_INDEXED_DIR:-build/native-indexed-x64}
source=corpora/word-indexed/native-locals.ts

build_profiles() (
  engine=$1
  dir=$2
  export AS_SIMD_TARGET=x64
  if [ "$engine" != default ]; then export AS_SIMD_ENGINE="$engine"; fi
  previous=0
  if [ "$engine" = wago ]; then previous=saturation; fi
  mkdir -p "$dir"
  ln -sf ../../plain.wasm "$dir/plain.wasm"
  ln -sf ../../hand.wasm "$dir/hand.wasm"
  AS_SIMD_NATIVE_INDEXED_STREAMS="$previous" "$asc" "$source" --config none --enable simd --exportRuntime -O3 \
    --transform ./transform -o "$dir/control.wasm"
  AS_SIMD_NATIVE_INDEXED_STREAMS=1 "$asc" "$source" --config none --enable simd --exportRuntime -O3 \
    --transform ./transform -o "$dir/auto.wasm"
  ln -sf auto.wasm "$dir/default.wasm"
  node corpora/word-indexed/check.mjs "$dir" native-execution
)

action=${1:?build, verify, measure or report}
case "$action" in
  build)
    asc=node_modules/.bin/asc
    mkdir -p "$root"
    cp "${2:?input fixture}" "$root/input.bin"
    unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_NATIVE_INDEXED_STREAMS AS_SIMD_PORTABLE_STREAMS
    for profile in generic tuned; do
      out="$root/$profile"
      mkdir -p "$out/x64"
      "$asc" "$source" --config none --enable simd -O3 --exportRuntime -o "$out/plain.wasm"
      "$asc" corpora/word-indexed/native-hand.ts --config none --enable simd -O3 --exportRuntime -o "$out/hand.wasm"
      if [ "$profile" = generic ]; then build_profiles default "$out/x64/default"; fi
      for engine in v8 jsc wago; do
        if [ "$profile" = tuned ]; then build_profiles "$engine" "$out/x64/$engine"
        else ln -sfn default "$out/x64/$engine"; fi
      done
    done
    ;;
  verify)
    asc=node_modules/.bin/asc
    unset AS_SIMD_ENGINE AS_SIMD_NATIVE_INDEXED_STREAMS AS_SIMD_PORTABLE_STREAMS
    export AS_SIMD_TARGET=x64
    for engine in default v8 jsc wago; do
      profile=tuned
      if [ "$engine" = default ]; then profile=generic; else export AS_SIMD_ENGINE="$engine"; fi
      dir="$root/$profile/x64/$engine"
      "$asc" "$source" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$dir/default-verified.wasm"
      cmp "$dir/default-verified.wasm" "$dir/auto.wasm"
      node corpora/buffer-addressing/check-ordered-wrap.mjs "$dir/plain.wasm" "$dir/default-verified.wasm"
    done
    kernels=corpora/word-indexed/native-range-kernels.ts
    unset AS_SIMD_ENGINE
    set -- "$kernels" --config none --enable simd --runtime stub --initialMemory 8 --maximumMemory 8 -O3
    "$asc" "$@" -o "$root/range-plain.wasm"
    "$asc" "$@" --transform ./transform -o "$root/range-default.wasm" -t "$root/range-default.wat"
    node corpora/word-indexed/check-ranges.mjs "$root/range-plain.wasm" "$root/range-default.wasm"
    awk '
      /^ \(func / { name = $2 }
      name ~ /\/range(ByteResidual|CounterAdd)$/ && /loop .*while-/ { selected[name] = 1 }
      name ~ /\/rangeDepthBlend$/ && /loop .*for-loop/ { retained = 1 }
      END { exit !(length(selected) == 2 && retained) }
    ' "$root/range-default.wat"
    ;;
  measure|report)
    profile=${2:?generic or tuned}
    if [ "$action" = measure ]; then runner=${3:?Wago runner path}; fi
    case "$profile" in generic|tuned) ;; *) exit 2 ;; esac
    out="$root/$profile"
    export AS_SIMD_INDEXED_NATIVE=1 AS_SIMD_INDEXED_SIZES="1024 65536 1048576"
    for phase in 0 1; do
      export AS_SIMD_BUFFER_PHASE="$phase"
      results="$out/phase-$phase"
      if [ "$action" = measure ]; then
        AS_SIMD_INDEXED_ROOT="$out" AS_SIMD_INDEXED_RESULTS="$results" \
          sh corpora/word-indexed/measure.sh x64 "$root/input.bin" "$runner" native-locals
      else
        for order in forward reverse; do
          set -- "$results"/*-"$order"-*.jsonl
          test "$#" -eq 21
        done
        AS_SIMD_UNARY_MODULES="$out" node corpora/stream-cursors/report-tiles.mjs "$root/input.bin" "$results"
      fi
    done
    ;;
  *) exit 2 ;;
esac
