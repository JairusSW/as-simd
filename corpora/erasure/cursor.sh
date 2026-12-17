#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, check, verify, or measure}
arch=${2:?arm64 or x64}
out=build/erasure-cursor/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand one two four staged4; do
        set -- --transform ./transform
        setting=0
        case "$profile" in
          plain) set -- ;;
          hand) set -- --use AS_SIMD_HAND_NIBBLES=1 --use AS_SIMD_HAND_FUSED=1 ;;
          one) setting=1 ;;
          two) setting=2 ;;
          four) setting=4 ;;
          staged4) setting=staged4 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_CURSOR_MAP_FUSION="$setting" \
          node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --exportRuntime \
          --use AS_SIMD_GF256=1 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate "$dir/$profile.wasm"
        if [ "$setting" != 0 ]; then
          sed -n '/loop .*as-simd-cursor-map-/,/br_if .*as-simd-cursor-map-/p' "$dir/$profile.wat" | rg 'i8x16\.swizzle' >/dev/null
        fi
      done
      node corpora/erasure/check.mjs --bytes "$dir"/*.wasm
    done
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let seed = 17543447;
writeFileSync(process.argv[2], Uint8Array.from({ length: 65536 }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed & 255;
}));
JS
    if [ "${AS_SIMD_ERASURE_MODULES_ONLY:-0}" != 1 ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  check)
    dir="$out/check"
    mkdir -p "$dir"
    for name in live gf16; do
      fixture=corpora/erasure/index.ts
      if [ "$name" = live ]; then fixture=corpora/erasure/cursor-live.ts; fi
      for mode in plain:0 one:1 two:2 four:4 staged4:staged4; do
        profile=${mode%:*}
        width=${mode#*:}
        set --
        if [ "$width" != 0 ]; then set -- --transform ./transform; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_CURSOR_MAP_FUSION="$width" \
          node_modules/.bin/asc "$fixture" --config none --enable simd -O3 "$@" \
          -o "$dir/$name-$profile.wasm" -t "$dir/$name-$profile.wat"
        if [ "$width" != 0 ]; then rg -q 'as-simd-cursor-map-' "$dir/$name-$profile.wat"; fi
      done
    done
    node corpora/erasure/check-cursor-live.mjs "$dir"/live-*.wasm
    node corpora/erasure/check.mjs "$dir"/gf16-*.wasm
    ;;
  verify)
    unset AS_SIMD_CURSOR_MAP_FUSION
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --exportRuntime \
        --transform ./transform --use AS_SIMD_GF256=1 -o "$dir/default.wasm"
      cmp "$dir/staged4.wasm" "$dir/default.wasm"
      node corpora/erasure/check.mjs --bytes "$dir/plain.wasm" "$dir/default.wasm"
    done
    ;;
  measure)
    AS_SIMD_PAIRED_OUTPUT_SPANS=2 sh corpora/measure-paired-streams.sh "$out" erasure-cursor "$revision" one two four staged4
    ;;
  *) exit 2 ;;
esac
