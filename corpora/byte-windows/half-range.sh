#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?arm64 or x64}
out=build/window-half-range/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control tile sample hand; do
        src=half-range
        set -- --config none -O3 --use HAND=0 --exportRuntime
        case "$profile" in
          plain) set -- "$@" --enable simd ;;
          hand) set -- "$@" --disable simd --transform ./transform; src=half-range-hand ;;
          *) set -- "$@" --disable simd --transform ./transform ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_WINDOWS=stream \
          AS_SIMD_WORD_WINDOW_HALF_RANGE="$profile" node_modules/.bin/asc "corpora/byte-windows/$src.ts" \
          "$@" -o "$dir/$profile.wasm"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      if cmp -s "$dir/control.wasm" "$dir/tile.wasm" || cmp -s "$dir/tile.wasm" "$dir/sample.wasm"; then
        echo "$arch/$engine must emit three distinct packed schedules" >&2
        exit 1
      fi
      node corpora/byte-windows/check-native.mjs --wide --bands \
        "$dir/plain.wasm" "$dir/control.wasm" "$dir/tile.wasm" "$dir/sample.wasm" "$dir/hand.wasm"
    done
    node --input-type=module - "$out" <<'NODE'
import { writeFileSync } from "node:fs";
const out = process.argv[2];
let state = 0x1e889d9f;
const data = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
writeFileSync(out + "/full.bin", data);
writeFileSync(out + "/low.bin", data.map(byte => byte & 127));
writeFileSync(out + "/high.bin", data.map(byte => byte | 128));
NODE
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    for fixture in low high full; do
      for phase in 0 1; do
        AS_SIMD_PAIRED_INPUT="$out/$fixture.bin" AS_SIMD_PAIRED_PHASE="$phase" \
          AS_SIMD_PAIRED_RESULTS="$out/$fixture/phase-$phase" AS_SIMD_PAIRED_BASELINES="plain control hand" \
          sh corpora/measure-paired-streams.sh "$out" half-range-windows "$revision" tile sample
      done
    done
    ;;
  *) exit 2 ;;
esac
