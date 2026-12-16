#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-profile or measure}
arch=${2:?arm64 or x64}
out=build/native-q15/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build|verify)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto strict; do
        set -- --config none --enable simd -O3 --exportRuntime
        if [ "$profile" = strict ]; then
          set -- "$@" --disable relaxed-simd
        else
          set -- "$@" --enable relaxed-simd
        fi
        mode=0
        case "$profile" in
          control) set -- "$@" --transform ./transform ;;
          hand) set -- "$@" --use AS_SIMD_Q15_HAND=1 ;;
          auto) set -- "$@" --transform ./transform; mode=1 ;;
          strict) set -- "$@" --transform ./transform; mode=1 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_Q15_NATIVE="$mode" \
          node_modules/.bin/asc corpora/q15/native.ts "$@" -o "$dir/$profile.wasm"
      done
      wasm-tools validate --features all,-relaxed-simd "$dir/strict.wasm"
      node corpora/q15/check-native.mjs "$dir"
    done
    if [ "$action" = verify ]; then exit; fi
    node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
const buffer = new ArrayBuffer(65536);
const view = new DataView(buffer);
let state = 0x2ef89375;
for (let i = 0; i < buffer.byteLength; i += 2) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  view.setInt16(i, state, true);
}
// The runner places the second plane at a 16-byte skew.
view.setInt16(0, -32768, true);
view.setInt16(16, -32768, true);
writeFileSync(process.argv[2], new Uint8Array(buffer));
NODE
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  verify-profile)
    test "$arch" = x64
    unset AS_SIMD_Q15_NATIVE
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/q15/native.ts \
        --config none --enable simd --enable relaxed-simd -O3 --exportRuntime --transform ./transform \
        -o "$dir/selected.wasm"
      if [ "$engine" = wago ]; then
        cmp "$dir/auto.wasm" "$dir/selected.wasm"
      else
        node --input-type=module - "$dir" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const dir = process.argv[2];
const main = Object.fromEntries(["selected", "auto", "control"].map(profile =>
  [profile, b.readBinary(readFileSync(`${dir}/${profile}.wasm`))]));
for (const [name, timing] of Object.entries({
  variableWindow: "control", saturatingMix: "control",
  stereoGain: "auto", positiveWindow: "auto", reversePhase: "auto",
})) {
  const lookup = mod => {
    const symbol = b.getExportInfo(mod.getExport(name)).value;
    const fn = b.getFunctionInfo(mod.getFunction(symbol));
    return { body: b.emitText(fn.body), vars: fn.vars };
  };
  assert.deepEqual(lookup(main.selected), lookup(main[timing]), name);
}
for (const mod of Object.values(main)) mod.dispose();
NODE
      fi
      node corpora/q15/check-native.mjs "$dir" selected
    done
    ;;
  measure)
    export JSC_useWasmRelaxedSIMD=1
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" AS_SIMD_PAIRED_BASELINES="plain control hand" \
        sh corpora/measure-paired-streams.sh "$out" native-q15 "$revision" auto
    done
    ;;
  *) exit 2 ;;
esac
