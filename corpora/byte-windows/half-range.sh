#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify-profile or measure}
arch=${2:?arm64 or x64}
out=build/window-half-range/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
profiles="plain control tile sample hand"
if [ "${AS_SIMD_HALF_RANGE_BANDS:-0}" = 1 ]; then
  out=build/window-half-range-bands/$arch
  profiles="plain control sample band16 band64 hand"
fi
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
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
      set --
      for profile in $profiles; do
        if [ "$profile" != control ] && cmp -s "$dir/control.wasm" "$dir/$profile.wasm"; then
          echo "$arch/$engine did not emit a distinct $profile module" >&2
          exit 1
        fi
        set -- "$@" "$dir/$profile.wasm"
      done
      node corpora/byte-windows/check-native.mjs --wide --bands "$@"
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
writeFileSync(out + "/bands.bin", data.map((byte, i) => {
  const section = i >>> 11;
  return section % 8 === 6 ? byte : (byte & 127) | ((section & 1) << 7);
}));
NODE
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  verify-profile)
    test "$arch" = arm64
    unset AS_SIMD_WORD_WINDOW_HALF_RANGE AS_SIMD_WORD_WINDOWS
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      for profile in control sample previous selected; do
        unset AS_SIMD_WORD_WINDOW_HALF_RANGE AS_SIMD_WORD_WINDOWS
        case "$profile" in
          control|sample) export AS_SIMD_WORD_WINDOW_HALF_RANGE="$profile" AS_SIMD_WORD_WINDOWS=stream ;;
          previous) export AS_SIMD_WORD_WINDOW_HALF_RANGE=0 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
          corpora/byte-windows/half-range.ts --config none -O3 --use HAND=0 --exportRuntime --disable simd \
          --transform ./transform -o "$dir/verify-$profile.wasm" -t "$dir/verify-$profile.wat"
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/verify-$profile.wasm"
      done
      cmp "$dir/control.wasm" "$dir/verify-control.wasm"
      cmp "$dir/sample.wasm" "$dir/verify-sample.wasm"
      node --input-type=module - "$dir" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function functions(profile, source) {
  const wat = readFileSync(`${process.argv[2]}/verify-${profile}.wat`, "utf8");
  const expression = new RegExp(`^ \\(func \\$corpora/byte-windows/${source}/[^\\s]+[\\s\\S]+?^ \\)`, "gm");
  const bodies = wat.match(expression);
  assert.ok(bodies?.length >= 3, `${profile}/${source}`);
  return bodies;
}
assert.deepEqual(functions("control", "wide"), functions("previous", "wide"));
assert.deepEqual(functions("sample", "wide"), functions("selected", "wide"));
assert.deepEqual(functions("previous", "index"), functions("selected", "index"));
NODE
      node corpora/byte-windows/check-native.mjs --wide --bands \
        "$dir/plain.wasm" "$dir/verify-previous.wasm" "$dir/verify-selected.wasm"
      for mode in previous selected; do
        unset AS_SIMD_WORD_WINDOW_HALF_RANGE AS_SIMD_WORD_WINDOWS
        if [ "$mode" = previous ]; then export AS_SIMD_WORD_WINDOW_HALF_RANGE=0; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/applications/index.ts \
          --config none -O3 --exportRuntime --disable simd --transform ./transform -o "$dir/cohort-$mode.wasm"
      done
      cmp "$dir/cohort-previous.wasm" "$dir/cohort-selected.wasm"
    done
    ;;
  measure)
    fixtures="low high full"
    baselines="plain control hand"
    candidates="tile sample"
    if [ "${AS_SIMD_HALF_RANGE_BANDS:-0}" = 1 ]; then
      fixtures="low high full bands"
      baselines="plain control sample hand"
      candidates="band16 band64"
    fi
    for fixture in $fixtures; do
      for phase in 0 1; do
        AS_SIMD_PAIRED_INPUT="$out/$fixture.bin" AS_SIMD_PAIRED_PHASE="$phase" \
          AS_SIMD_PAIRED_RESULTS="$out/$fixture/phase-$phase" AS_SIMD_PAIRED_BASELINES="$baselines" \
          sh corpora/measure-paired-streams.sh "$out" half-range-windows "$revision" $candidates
      done
    done
    ;;
  *) exit 2 ;;
esac
