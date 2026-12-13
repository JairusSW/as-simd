#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=wide-sign-counts
root="build/$suite"
profiles="plain control hand shuffle narrow swar"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
        hand=0
        if [ "$profile" = hand ]; then hand=1; fi
        case "$profile" in
          plain|hand) set -- ;;
          *) set -- --transform ./transform ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WIDE_SIGN_COUNTS="$profile" \
          node_modules/.bin/asc corpora/flag-counts/wide.ts --config none --enable simd --exportRuntime \
          -O3 --use HAND="$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      for profile in shuffle narrow; do
        test "$(rg -c 'i8x16.bitmask' "$dir/$profile.wat")" -eq 2
      done
      test "$(rg -c 'i64.popcnt' "$dir/swar.wat")" -eq 2
      node corpora/flag-counts/wide-check.mjs "$dir" "$root/pcm.bin"
    done
    ;;
  verify-default)
    test "$arch" = arm64
    unset AS_SIMD_WIDE_SIGN_COUNTS
    for engine in v8 jsc wago; do
      case "$engine" in v8) profile=shuffle ;; jsc) profile=swar ;; wago) profile=narrow ;; esac
      dir="$root/$arch/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/flag-counts/wide.ts --config none --enable simd --exportRuntime \
        -O3 --use HAND=0 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/default.wasm" "$dir/$profile.wasm"
    done
    ;;
  measure)
    wago=${3:?Wago stream runner}
    results="$root/results/$arch"
    mkdir -p "$results"
    input="$root/pcm.bin"
    for size in 1024 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          for profile in plain hand shuffle narrow swar; do
            if [ "$order" = forward ]; then set -- control "$profile"
            else set -- "$profile" control; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
