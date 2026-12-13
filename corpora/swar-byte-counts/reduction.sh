#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
root="build/byte-reduction/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  build)
    for engine in v8 jsc wago; do
      checks=node
      if [ "$engine" = jsc ]; then checks=bun; fi
      for suite in applications text-statistics; do
        src=corpora/applications/index.ts
        check=corpora/swar-byte-counts/check.mjs
        reductions=11
        if [ "$suite" = text-statistics ]; then
          src=corpora/text-statistics/words.ts
          check=corpora/text-statistics/check.mjs
          reductions=6
        fi
        dir="$root/$engine/$suite"
        mkdir -p "$dir"
        for variant in ordinary multiply; do
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BYTE_REDUCTION="$variant" AS_SIMD_OPTIMIZE_DEBUG=1 \
            node_modules/.bin/asc "$src" --config none --exportRuntime -O3 --disable simd --transform ./transform \
              -o "$dir/$variant.wasm" -t "$dir/$variant.wat" 2> "$dir/$variant.log" || {
                cat "$dir/$variant.log" >&2
                exit 1
              }
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$variant.wasm"
        done
        rg -Fq "reduced $reductions packed byte counts with multiplication" "$dir/multiply.log"
        if [ "$suite" = text-statistics ] && [ "$arch" = arm64 ]; then
          awk '
            function check() { if (kernel && (loads != 2 || loops != 1)) bad = 1 }
            /^ \(func / {
              check(); kernel = $2 ~ /\/(summarizeJson|summarizeCsv)$/; kernels += kernel
              loads = loops = 0
            }
            kernel && $1 == "i64.load" { ++loads }
            kernel && $1 == "loop" && $2 ~ /as-simd-word-scans$/ { ++loops }
            END { check(); if (bad || kernels != 2) exit 1 }
          ' "$dir/multiply.wat"
        fi
        "$checks" "$check" "$dir/ordinary.wasm" "$dir/multiply.wasm"
      done
    done
    ;;
  check-wago|measure)
    input=$3
    wago=$4
    out="$root/results"
    if [ "$action" = measure ]; then
      mkdir -p "$out"
      node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$out/host.json"
    fi
    for size in 65536 1048576; do
      for suite in applications text-statistics; do
        runnerSuite=byte-reduction
        if [ "$suite" = text-statistics ]; then runnerSuite=word-text-reduction; fi
        if [ "$action" = check-wago ]; then
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago/$suite" "$input" check "$revision" "$runnerSuite"
          continue
        fi
        for order in forward reverse; do
          for engine in v8 jsc; do
            runtime=node
            if [ "$engine" = jsc ]; then runtime=bun; fi
            dir="$root/$engine/$suite"
            set -- "$dir/ordinary.wasm" "$dir/multiply.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 4194304 \
              > "$out/$engine-$suite-$order-$size.jsonl"
          done
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago/$suite" "$input" "$order" "$revision" "$runnerSuite" \
            > "$out/wago-$suite-$order-$size.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
