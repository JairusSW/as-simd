#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, measure or verify}
arch=${2:?arm64 or x64}
out=build/integer-fir/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain hand control auto roll2 roll4; do
        set -- --transform ./transform
        hand=0 factor=0 roll=0
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          auto) factor=1 ;;
          roll2|roll4) factor=1; roll=${profile#roll} ;;
        esac
        AS_SIMD_FACTOR_WEIGHTED_SUMS="$factor" AS_SIMD_ROLLING_FIR="$roll" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/integer-fir/index.ts --config none --enable simd --exportRuntime \
          --use "HAND=$hand" -O3 "$@" -o "$dir/$profile.wasm"
        wasm-tools validate "$dir/$profile.wasm"
      done
      node corpora/integer-fir/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" \
        "$dir/auto.wasm" "$dir/roll2.wasm" "$dir/roll4.wasm"
    done
    for profile in plain auto; do
      set --
      if [ "$profile" = auto ]; then set -- --transform ./transform; fi
      AS_SIMD_FACTOR_WEIGHTED_SUMS=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
        node_modules/.bin/asc corpora/integer-fir/effects.ts --config none --enable simd -O3 "$@" -o "$out/effects-$profile.wasm"
    done
    node corpora/integer-fir/check-effects.mjs "$out/effects-plain.wasm" "$out/effects-auto.wasm"
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let seed = 4879357;
const input = Uint8Array.from({ length: 65536 }, () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed >>> 24;
});
writeFileSync(process.argv[2], input);
JS
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    sh corpora/measure-paired-streams.sh "$out" integer-fir "$revision" auto roll2 roll4
    ;;
  verify)
    unset AS_SIMD_FACTOR_WEIGHTED_SUMS AS_SIMD_ROLLING_FIR
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      case "$arch-$engine" in
        arm64-v8|arm64-wago) selected=roll4 ;;
        arm64-jsc|x64-*) selected=roll2 ;;
        *) exit 2 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/integer-fir/index.ts --config none --enable simd --exportRuntime \
        --use HAND=0 -O3 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/$selected.wasm" "$dir/default.wasm"
      node corpora/integer-fir/check.mjs "$dir/plain.wasm" "$dir/default.wasm"
    done
    ;;
  *) exit 2 ;;
esac
