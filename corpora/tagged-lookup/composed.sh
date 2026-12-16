#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/tagged-composed/x64
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:?build, verify-profile or measure}" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control auto hand; do
        set -- --config none --enable simd --enable relaxed-simd -O3 --exportRuntime
        composed=0
        case "$profile" in
          control) set -- "$@" --transform ./transform ;;
          auto) set -- "$@" --transform ./transform; composed=1 ;;
          hand) set -- "$@" --use AS_SIMD_HAND_LOOKUP=1 ;;
        esac
        AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" AS_SIMD_COMPOSED_SWIZZLES="$composed" \
          node_modules/.bin/asc corpora/tagged-lookup/composed.ts "$@" \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm" "$dir/hand.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm" "$dir/hand.wasm"
      node --input-type=module - "$dir" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = profile => readFileSync(`${process.argv[2]}/${profile}.wat`, "utf8");
for (const profile of ["plain", "control", "auto", "hand"]) {
  const wasm = read(profile);
  for (const name of ["cappedPalette", "opacityPalette", "selectedPalette"]) {
    const body = wasm.split(/^ \(func /m).find(fn => fn.startsWith(`$corpora/tagged-lookup/composed/${name} `));
    assert.ok(body, name);
    const relaxed = profile === "auto" || profile === "hand";
    assert.equal(body.includes("i8x16.relaxed_swizzle"), relaxed, profile + "/" + name);
    assert.equal(body.includes("i8x16.swizzle"), !relaxed, profile + "/" + name);
  }
}
NODE
    done
    AS_SIMD_TARGET=x64 AS_SIMD_COMPOSED_SWIZZLES=1 \
      node_modules/.bin/asc corpora/tagged-lookup/composed.ts --config none --enable simd \
      --disable relaxed-simd -O3 --transform ./transform -o "$out/strict-feature-disabled.wasm"
    wasm-tools validate --features all,-relaxed-simd "$out/strict-feature-disabled.wasm"
    node corpora/nibble-lookup/input.mjs "$out/input.bin"
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  verify-profile)
    unset AS_SIMD_COMPOSED_SWIZZLES
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      expected=auto
      if [ "$engine" = jsc ]; then expected=control; fi
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/tagged-lookup/composed.ts --config none --enable simd \
        --enable relaxed-simd -O3 --exportRuntime --transform ./transform -o "$dir/selected.wasm"
      cmp "$dir/$expected.wasm" "$dir/selected.wasm"
    done
    ;;
  measure)
    export JSC_useWasmRelaxedSIMD=1 AS_SIMD_PAIRED_BASELINES="plain control hand"
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" \
        sh corpora/measure-paired-streams.sh "$out" tagged-composed "$revision" auto
    done
    ;;
  *) exit 2 ;;
esac
