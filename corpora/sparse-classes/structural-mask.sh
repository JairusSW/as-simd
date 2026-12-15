#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=$1
root=build/structural-mask
case "$action" in *-batch) root=build/structural-batch ;; esac
case "$action" in
  build|build-batch)
    shift
    mkdir -p "$root"
    src=corpora/sparse-classes/structural-mask.ts
    asc=node_modules/.bin/asc
    for stem in plain hand; do
      hand=0
      if [ "$stem" = hand ]; then hand=1; fi
      input="$src"
      if [ "$action:$stem" = build-batch:hand ]; then input=corpora/sparse-classes/structural-batch-hand.ts; fi
      "$asc" "$input" --config none --enable simd -O3 --exportRuntime --use "HAND=$hand" -o "$root/$stem.wasm"
    done
    for target in "$@"; do
      dir="$root/$target"
      mkdir -p "$dir"
      for profile in control:0 auto:1; do
        name=${profile%:*}
        (
          export AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}"
          if [ "$action" = build-batch ]; then
            unset AS_SIMD_ROTATED_BYTE_SETS
            export AS_SIMD_LATE_MASK_COUNTS="${profile#*:}"
          else
            export AS_SIMD_ROTATED_BYTE_SETS="${profile#*:}" AS_SIMD_LATE_MASK_COUNTS=0
          fi
          "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
            -o "$dir/$name.wasm" -t "$dir/$name.wat"
        )
      done
      cp "$root/plain.wasm" "$root/hand.wasm" "$dir/"
      if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then exit 1; fi
      if [ "$action" = build-batch ]; then
        test "$(rg -c 'loop .*?-lane-count-inner$' "$dir/auto.wat")" -eq 2
        if rg -q 'loop .*?-lane-count-inner$' "$dir/control.wat"; then exit 1; fi
        node corpora/sparse-classes/check-structural-batch.mjs \
          "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
        if [ "${target%-*}" = arm64 ]; then
          env -u AS_SIMD_ROTATED_BYTE_SETS -u AS_SIMD_LATE_MASK_COUNTS \
            AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="${target#*-}" \
            "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
              -o "$dir/default.wasm"
          cmp "$dir/auto.wasm" "$dir/default.wasm"
        fi
      elif [ "${target%-*}" = arm64 ]; then
        env -u AS_SIMD_ROTATED_BYTE_SETS AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="${target#*-}" \
          AS_SIMD_LATE_MASK_COUNTS=0 \
          "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
            -o "$dir/default.wasm"
        case "$target" in
          arm64-v8|arm64-jsc) cmp "$dir/auto.wasm" "$dir/default.wasm" ;;
          arm64-wago) cmp "$dir/control.wasm" "$dir/default.wasm" ;;
        esac
      fi
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    ;;
  measure|measure-batch)
    arch=$2
    input=$3
    wago=$4
    out="$root/results"
    mkdir -p "$out"
    for engine in v8 jsc wago; do
      dir="$root/$arch-$engine"
      for size in 65536 1048576; do
        for order in forward reverse; do
          if [ "$engine" = wago ]; then
            AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir" "$input" "$order" \
              227dfd64ddb3760ae8547eb69a27da38c6cd8676 structural-mask > "$out/$arch-wago-$order-$size.jsonl"
          else
            runtime=node
            if [ "$engine" = jsc ]; then runtime=bun; fi
            for base in plain control hand; do
              set -- "$dir/$base.wasm" "$dir/auto.wasm"
              if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
              "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
                > "$out/$arch-$engine-$base-to-auto-$order-$size.jsonl"
            done
          fi
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
