#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=${AS_SIMD_EQUAL_INPUT_SUITE:-equal-input-maps}
case "$suite" in
  equal-input-maps) source=corpora/bulk-memory/equal-inputs.ts; hand=corpora/bulk-memory/equal-inputs-hand.ts; flag=AS_SIMD_BULK_EQUAL_INPUTS ;;
  equal-bitwise-maps) source=corpora/stream-cursors/ternary.ts; hand=corpora/stream-cursors/ternary-hand.ts; flag=AS_SIMD_BULK_EQUAL_BITWISE ;;
  *) exit 2 ;;
esac
root="build/$suite"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        entry=$source
        enabled=0
        case "$profile" in
          hand) entry=$hand; set -- ;;
          plain) set -- ;;
          control) set -- --transform ./transform ;;
          auto) set -- --transform ./transform; enabled=1 ;;
        esac
        env AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$flag=$enabled" \
          node_modules/.bin/asc "$entry" --config none --enable simd --enable bulk-memory --exportRuntime \
          -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      fill_count=$(awk '$1 == "memory.fill" { ++n } END { print n+0 }' "$dir/control.wat")
      copy_count=$(awk '$1 == "memory.copy" { ++n } END { print n+0 }' "$dir/control.wat")
      if [ "$suite" = equal-bitwise-maps ]; then
        test "$(rg -c '^ +memory.fill$' "$dir/auto.wat")" -gt "$fill_count"
        test "$(rg -c '^ +memory.copy$' "$dir/auto.wat")" -gt "$copy_count"
        node corpora/bulk-memory/check-equal-bitwise.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      else
        test "$(rg -c '^ +memory.fill$' "$dir/auto.wat")" -eq "$((fill_count + 2))"
        test "$(rg -c '^ +memory.copy$' "$dir/auto.wat")" -eq "$((copy_count + 1))"
        node corpora/stream-order/traps.mjs --large-groups --equal-inputs \
          "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      fi
    done
    ;;
  verify-default)
    test "$suite" = equal-input-maps
    test "$arch" = arm64
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      env -u AS_SIMD_BULK_EQUAL_INPUTS AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/bulk-memory/equal-inputs.ts --config none --enable simd --enable bulk-memory \
        --exportRuntime -O3 --transform ./transform -o "$dir/default.wasm"
      case "$engine" in wago) profile=control ;; *) profile=auto ;; esac
      cmp "$dir/default.wasm" "$dir/$profile.wasm"
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    export AS_SIMD_BUFFER_PHASE=0
    if [ "$suite" = equal-bitwise-maps ]; then
      sizes="65536 1048576"; round=8388608; pairs="auto auto-plain auto-hand"
    else
      sizes="1024 65536 1048576"; round=33554432; pairs="plain hand auto auto-hand"
    fi
    for layout in equal separate; do
      if [ "$layout" = equal ]; then export AS_SIMD_INPUT_ALIAS=equal
      else unset AS_SIMD_INPUT_ALIAS; fi
      results="$root/results/$arch/$layout"
      mkdir -p "$results"
      for size in $sizes; do
        for order in forward reverse; do
          for runtime in node bun; do
            case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
            dir="$root/$arch/$engine"
            for profile in $pairs; do
              case "$profile" in
                auto-hand) baseline=hand; candidate=auto ;;
                auto-plain) baseline=plain; candidate=auto ;;
                *) baseline=control; candidate=$profile ;;
              esac
              if [ "$order" = forward ]; then set -- "$baseline" "$candidate"
              else set -- "$candidate" "$baseline"; fi
              "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" "$round" \
                > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
            done
          done
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
            227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
