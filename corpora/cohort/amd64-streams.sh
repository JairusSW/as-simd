#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/amd64-streams
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:?build, verify, or measure}" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control typed2 typed4 staged4 staged8 words4; do
        set -- --disable simd --transform ./transform
        width=0
        memory=direct
        case "$profile" in
          plain) set -- --enable simd ;;
          control) ;;
          typed*) width=${profile#typed} ;;
          staged*) width=${profile#staged}; memory=staged ;;
          words4) width=4; memory=words ;;
        esac
        AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" \
          AS_SIMD_WORD_FLOAT_STREAM="$width" AS_SIMD_WORD_FLOAT_STREAM_MEMORY="$memory" \
          AS_SIMD_WORD_FLOAT_BINARY_STREAM="$width" AS_SIMD_WORD_FLOAT_BINARY_MEMORY="$memory" \
          AS_SIMD_WORD_UNARY_STREAM="$width" \
          node_modules/.bin/asc corpora/cohort/amd64-streams.ts --config none --exportRuntime -O3 \
            "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir"/typed?.wasm "$dir"/staged?.wasm "$dir/words4.wasm"
      node corpora/stream-order/traps.mjs --prime-heap \
        "$dir/plain.wasm" "$dir/control.wasm" "$dir"/typed?.wasm "$dir"/staged?.wasm "$dir/words4.wasm"
      node corpora/cohort/check-amd64-floats.mjs "$dir"/*.wasm
      for profile in typed2 typed4 staged4 staged8; do
        awk '/^ \(func .*\/audioMix /{hot=1;next} /^ \(func /{hot=0}
          hot && /f32\.load/ {found=1}
          END {if (!found) exit 1}' "$dir/$profile.wat"
      done
    done
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
const bytes = new Uint8Array(65536);
const floats = new DataView(bytes.buffer);
let state = 0x39053517;
for (let i = 0; i < bytes.length; i += 4) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  floats.setFloat32(i, state / 0x10000000, true);
}
writeFileSync(process.argv[2], bytes);
JS
    CGO_ENABLED=0 GOOS=linux GOARCH=amd64 sh corpora/json-as/digit-runs/build-wago.sh \
      "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  verify)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/cohort/amd64-streams.ts --config none --disable simd --exportRuntime -O3 \
          --transform ./transform -o "$dir/selected.wasm"
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/selected.wasm"
      node corpora/cohort/check-amd64-floats.mjs "$dir/selected.wasm"
      node corpora/stream-order/traps.mjs --prime-heap "$dir/plain.wasm" "$dir/selected.wasm"
      node --input-type=module - "$dir/staged4.wasm" "$dir/selected.wasm" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [measured, selected] = process.argv.slice(2).map(path => b.readBinary(readFileSync(path)));
function body(module, name) {
  const { value } = b.getExportInfo(module.getExport(name));
  const info = b.getFunctionInfo(module.getFunction(value));
  const code = b.emitText(info.body);
  assert.doesNotMatch(code, /\(call(?:_|\s)/, "the timed loop must be self-contained");
  return [info.params, info.results, info.vars, code];
}
for (const name of ["audioDifference", "audioMix", "vectorBias", "vectorGain"]) {
  assert.deepEqual(body(selected, name), body(measured, name), name);
}
measured.dispose();
selected.dispose();
JS
    done
    ;;
  measure)
    AS_SIMD_PAIRED_BASELINES="plain control" sh corpora/measure-paired-streams.sh "$out" amd64-streams "$revision" \
      typed2 typed4 staged4 staged8 words4
    ;;
  *) exit 2 ;;
esac
