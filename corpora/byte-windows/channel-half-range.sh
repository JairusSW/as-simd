#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify-default, or measure}
arch=${2:?arm64 or x64}
out="build/channel-half-range/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
baselines="plain control"
candidates="channels channels16 channels64"
if [ "$action" = verify-default ] || [ "${AS_SIMD_CHANNEL_ADAPTIVE:-0}" = 1 ]; then
  out="build/channel-half-range-adaptive/$arch"
  baselines="plain control shipping"
  candidates="channels-sample"
fi
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $baselines $candidates; do
        set -- --disable simd --transform ./transform
        if [ "$profile" = plain ]; then set -- --enable simd; fi
        (
          unset AS_SIMD_WORD_WINDOWS AS_SIMD_WORD_STRIDED_WINDOWS
          if [ "$profile" != shipping ]; then export AS_SIMD_WORD_WINDOWS=stream AS_SIMD_WORD_STRIDED_WINDOWS=1; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_WINDOW_HALF_RANGE="$profile" \
            node_modules/.bin/asc corpora/byte-windows/strided.ts --config none -O3 --exportRuntime \
              "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        )
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      node corpora/byte-windows/check-native.mjs --wide --bands --channels \
        "$dir/plain.wasm" "$dir/control.wasm" "$dir"/channels*.wasm
      for profile in $candidates; do
        if cmp -s "$dir/control.wasm" "$dir/$profile.wasm"; then exit 1; fi
      done
    done
    node --input-type=module - "$out" <<'JS'
import { writeFileSync } from "node:fs";
const out = process.argv[2];
let state = 0xb539ca61;
const data = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
writeFileSync(out + "/full.bin", data);
writeFileSync(out + "/channels.bin", data.map((value, i) => (value & 127) | (i % 4 === 3 ? 128 : 0)));
JS
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  verify-default)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
        corpora/byte-windows/strided.ts --config none -O3 --exportRuntime \
        --disable simd --transform ./transform -o "$dir/selected.wasm"
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/selected.wasm"
      node corpora/byte-windows/check-native.mjs --wide --bands --channels "$dir/plain.wasm" "$dir/selected.wasm"
      node --input-type=module - "$dir" "$arch" "$engine" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

const [dir, arch, engine] = process.argv.slice(2);
const profiles = {
  arm64: {
    v8: ["rgbaDilate5", "stereoPeak"],
    jsc: ["rgbaDilate5", "stereoMin", "stereoPeak"],
    wago: ["rgbaErode", "rgbaDilate5", "stereoMin", "stereoPeak"],
  },
  x64: {
    v8: ["rgbaErode", "rgbaDilate5", "stereoMin", "stereoPeak"],
    jsc: ["rgbaErode", "rgbaDilate5", "stereoPeak"],
    wago: ["stereoMin"],
  },
};
function body(module, name) {
  const { value } = binaryen.getExportInfo(module.getExport(name));
  const { body, params, results, vars } = binaryen.getFunctionInfo(module.getFunction(value));
  const code = binaryen.emitText(body).replace(/__as_simd_wordsWindow\d+(?:\$\d+)?/g, "__as_simd_wordsWindow");
  return [params, results, vars, code];
}
const [selected, sampled, prior] = ["selected", "channels-sample", "shipping"]
  .map(profile => binaryen.readBinary(readFileSync(`${dir}/${profile}.wasm`)));
for (const name of ["rgbDilate", "rgbaErode", "rgbaDilate5", "stereoMin", "stereoPeak"]) {
  const reference = profiles[arch][engine].includes(name) ? sampled : prior;
  assert.deepEqual(body(selected, name), body(reference, name), `${arch}/${engine}/${name}`);
}
[selected, sampled, prior].forEach(module => module.dispose());
JS
    done
    ;;
  measure)
    for fixture in channels full; do
      for phase in 0 1; do
        AS_SIMD_PAIRED_INPUT="$out/$fixture.bin" AS_SIMD_PAIRED_PHASE="$phase" \
          AS_SIMD_PAIRED_RESULTS="$out/$fixture/phase-$phase" AS_SIMD_PAIRED_BASELINES="$baselines" \
          sh corpora/measure-paired-streams.sh "$out" channel-half-range "$revision" $candidates
      done
    done
    ;;
  *) exit 2 ;;
esac
