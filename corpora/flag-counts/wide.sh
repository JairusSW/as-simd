#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=wide-sign-counts
profiles="plain control hand shuffle narrow swar"
if [ "${AS_SIMD_WIDE_SIGN_BATCH:-0}" = 1 ]; then
  suite=word-sign-loop
  profiles="plain control hand lanes end"
fi
root="build/$suite"
profileForEngine() {
  case "$1" in v8) echo shuffle ;; jsc) echo swar ;; wago) echo narrow ;; esac
}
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
        packed=$profile
        batch=0
        if [ "$suite" = word-sign-loop ]; then
          packed=$(profileForEngine "$engine")
          batch=$profile
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WIDE_SIGN_COUNTS="$packed" \
          AS_SIMD_WORD_SIGN_LOOP="$batch" \
          node_modules/.bin/asc corpora/flag-counts/wide.ts --config none --enable simd --exportRuntime \
          -O3 --use HAND="$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      if [ "$suite" = word-sign-loop ]; then
        for profile in lanes end; do
          test "$(rg -c '^ +loop .*as-simd-word-signs' "$dir/$profile.wat")" -eq 2
        done
      else
        for profile in shuffle narrow; do
          test "$(rg -c 'i8x16.bitmask' "$dir/$profile.wat")" -eq 2
        done
        test "$(rg -c 'i64.popcnt' "$dir/swar.wat")" -eq 2
      fi
      node corpora/flag-counts/wide-check.mjs "$dir" "$root/pcm.bin" $profiles
    done
    ;;
  verify-default)
    test "$arch" = arm64
    unset AS_SIMD_WIDE_SIGN_COUNTS
    if [ "$suite" = word-sign-loop ]; then
      unset AS_SIMD_WORD_SIGN_LOOP
    else
      export AS_SIMD_WORD_SIGN_LOOP=0
    fi
    for engine in v8 jsc wago; do
      profile=$(profileForEngine "$engine")
      if [ "$suite" = word-sign-loop ]; then profile=end; fi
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
          comparisons=$profiles
          if [ "$suite" = word-sign-loop ]; then comparisons="$comparisons lanes-hand end-hand"; fi
          for profile in $comparisons; do
            if [ "$profile" = control ]; then continue; fi
            case "$profile" in
              *-hand) baseline=hand; candidate=${profile%-hand} ;;
              *) baseline=control; candidate=$profile ;;
            esac
            if [ "$order" = forward ]; then set -- "$baseline" "$candidate"
            else set -- "$candidate" "$baseline"; fi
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
