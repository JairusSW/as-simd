#!/bin/sh
set -eu
arch=$1
root=build/xxh-signal-tags
fixture=corpora/xxhash64/stripe
for engine in v8 jsc wago; do
  dir="$root/$arch-$engine"
  mkdir -p "$dir"
  for profile in plain control hand auto; do
    set -- --transform ./transform
    hand=0
    recurrences=1
    case "$profile" in
      plain) set -- ;;
      hand) set --; hand=1 ;;
      control) recurrences=0 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_RECURRENCES="$recurrences" \
      node_modules/.bin/asc "$fixture/signals.ts" --config none --enable simd -O3 \
        --exportRuntime --use "HAND=$hand" "$@" -o "$dir/bench-$profile.wasm" \
        -t "$dir/bench-$profile.wat"
    if [ "$profile" = auto ]; then
      env -u AS_SIMD_WORD_RECURRENCES AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc "$fixture/signals.ts" --config none --enable simd -O3 \
          --exportRuntime --use HAND=0 "$@" -o "$dir/bench-default.wasm"
      cmp "$dir/bench-auto.wasm" "$dir/bench-default.wasm"
    fi
  done
  if ! grep -q 'i64x2.mul' "$dir/bench-control.wat" || grep -q 'i64x2.mul' "$dir/bench-auto.wat"; then
    echo "SIMD multiplication should appear only in the control for $engine" >&2
    exit 1
  fi
  node "$fixture/check-signals.mjs" "$dir"/*.wasm
done
