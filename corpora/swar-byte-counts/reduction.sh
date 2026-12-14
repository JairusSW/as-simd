#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
root="build/byte-reduction/$arch"
suites="applications text-statistics"
candidates=multiply
engines="v8 jsc wago"
experiment=${AS_SIMD_BYTE_REDUCTION_EXPERIMENT:-multiply}
case "$experiment" in
  multiply) ;;
  batches)
    root="build/byte-batches/$arch"
    suites=applications
    candidates="batch batch4"
    ;;
  compact)
    root="build/byte-batches-compact/$arch"
    suites=applications
    candidates="compact compact2 compact4"
    ;;
  compact-wago)
    root="build/byte-batches-compact-wago/$arch"
    suites=applications
    candidates="compact compact2 compact4"
    engines=wago
    ;;
  cursor)
    root="build/byte-batches-cursor/$arch"
    suites=applications
    candidates="cursor4 cursor-compact4"
    ;;
  banks)
    root="build/byte-batches-banks/$arch"
    suites=applications
    candidates="banks2 banks4"
    ;;
  *) exit 2 ;;
esac
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  build)
    for engine in $engines; do
      checks=node
      if [ "$engine" = jsc ]; then checks=bun; fi
      for suite in $suites; do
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
        for variant in ordinary $candidates; do
          setting=$variant
          if [ "$experiment" = compact ] && [ "$variant" = ordinary ]; then setting=batch4; fi
          if [ "$experiment" = compact-wago ] && [ "$variant" = ordinary ]; then setting=batch-wago; fi
          (
            export AS_SIMD_WORD_BYTE_REDUCTION="$setting"
            if [ "$experiment" = cursor ] && [ "$variant" = ordinary ]; then unset AS_SIMD_WORD_BYTE_REDUCTION; fi
            if [ "$experiment" = banks ]; then
              unset AS_SIMD_WORD_BYTE_REDUCTION AS_SIMD_WORD_BYTE_BANKS
              if [ "$variant" != ordinary ]; then export AS_SIMD_WORD_BYTE_BANKS="${variant#banks}"; fi
            fi
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE_DEBUG=1 \
              node_modules/.bin/asc "$src" --config none --exportRuntime -O3 --disable simd --transform ./transform \
                -o "$dir/$variant.wasm" -t "$dir/$variant.wat"
          ) 2> "$dir/$variant.log" || {
                cat "$dir/$variant.log" >&2
                exit 1
              }
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$variant.wasm"
        done
        if [ "$candidates" = multiply ]; then
          rg -Fq "reduced $reductions packed byte counts with multiplication" "$dir/multiply.log"
        else
          for variant in $candidates; do
            rg -Fq "batched $reductions packed byte count loops" "$dir/$variant.log"
            if [ "$experiment" = banks ] && cmp -s "$dir/ordinary.wasm" "$dir/$variant.wasm"; then
              echo "Expected a different accumulation schedule for $engine/$variant" >&2
              exit 1
            fi
          done
          if [ "$arch" = arm64 ] && { [ "$experiment" = batches ] || [ "$experiment" = compact-wago ]; }; then
            (
              unset AS_SIMD_WORD_BYTE_REDUCTION
              AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
                node_modules/.bin/asc "$src" --config none --exportRuntime -O3 --disable simd --transform ./transform \
                  -o "$dir/default.wasm" -t "$dir/default.wat"
            )
            if [ "$engine" = v8 ]; then cmp "$dir/default.wasm" "$dir/batch4.wasm"; fi
            wasm-tools validate --features all,-simd,-relaxed-simd "$dir/default.wasm"
          fi
          set -- --batches
        fi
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
        if [ "$candidates" = multiply ]; then set --; fi
        "$checks" "$check" "$@" "$dir"/*.wasm
        if [ "$experiment" = cursor ] && [ "$engine" = v8 ]; then
          live="$root/live"
          mkdir -p "$live"
          set --
          for variant in ordinary $candidates; do
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BYTE_REDUCTION="$variant" AS_SIMD_OPTIMIZE_DEBUG=1 \
              node_modules/.bin/asc corpora/swar-byte-counts/cursor-live.ts --config none --exportRuntime -O3 \
                --disable simd --transform ./transform -o "$live/$variant.wasm" 2> "$live/$variant.log"
            if [ "$variant" != ordinary ]; then rg -Fq 'batched 1 packed byte count loops' "$live/$variant.log"; fi
            set -- "$@" "$live/$variant.wasm"
          done
          "$checks" "$check" --cursor-state "$@"
        fi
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
      for suite in $suites; do
        runnerSuite=byte-reduction
        if [ "$suite" = text-statistics ]; then runnerSuite=word-text-reduction; fi
        case "$experiment" in
          batches) runnerSuite=byte-batches ;;
          compact|compact-wago) runnerSuite=byte-batches-compact ;;
          cursor) runnerSuite=byte-batches-cursor ;;
          banks) runnerSuite=byte-batches-banks ;;
        esac
        if [ "$action" = check-wago ]; then
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago/$suite" "$input" check "$revision" "$runnerSuite"
          continue
        fi
        for order in forward reverse; do
          for engine in $engines; do
            if [ "$engine" = wago ]; then continue; fi
            runtime=node
            if [ "$engine" = jsc ]; then runtime=bun; fi
            dir="$root/$engine/$suite"
            for candidate in $candidates; do
              label="$engine-$suite"
              if [ "$candidate" != multiply ]; then label="$label-$candidate"; fi
              set -- "$dir/ordinary.wasm" "$dir/$candidate.wasm"
              if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
              "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 4194304 \
                > "$out/$label-$order-$size.jsonl"
            done
          done
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago/$suite" "$input" "$order" "$revision" "$runnerSuite" \
            > "$out/wago-$suite-$order-$size.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
