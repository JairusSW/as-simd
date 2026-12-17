#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

action=${1:?build, runner, measure or report}
out=${AS_SIMD_BYTE_GATE_DIR:-build/packed-byte-gates}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
export AS_SIMD_PAIRED_SIZES=1048576 AS_SIMD_COHORT_ROUND_BYTES=4194304
export AS_SIMD_COHORT_ALTERNATIVES=block,word AS_SIMD_COHORT_SWAR=0
case "$action" in
  build)
    input=${2:?Twitter JSON input}
    mkdir -p "$out"
    cp "$input" "$out/twitter.bin"
    node -e 'require("node:fs").writeFileSync(process.argv[1], Buffer.from(Array.from({length:256}, (_, i) => i)))' "$out/full.bin"
    asc=node_modules/.bin/asc
    "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime -o "$out/plain.wasm"
    "$asc" corpora/handwritten/index.ts --config none --enable simd -O3 --exportRuntime -o "$out/hand.wasm"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      cp "$out/plain.wasm" "$out/hand.wasm" "$dir/"
      set -- "$dir/plain.wasm"
      for gate in wago block word; do
        file="$dir/$gate.wasm"
        AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BYTE_GATE="$gate" \
          "$asc" corpora/applications/index.ts --config none --disable simd -O3 --exportRuntime \
          --transform ./transform -o "$file"
        wasm-tools validate --features all,-simd,-relaxed-simd "$file"
        set -- "$@" "$file"
      done
      node corpora/check.mjs "$@"
      node corpora/swar-byte-counts/check.mjs --batches "$@"
    done
    ;;
  runner)
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure|report)
    for fixture in twitter full; do
      for phase in 0 1; do
        results="$out/$fixture/phase-$phase"
        input="$out/$fixture.bin"
        if [ "$action" = measure ]; then
          AS_SIMD_PAIRED_INPUT="$input" AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$results" \
            AS_SIMD_PAIRED_BASELINES="plain hand wago" \
            sh corpora/measure-paired-streams.sh "$out" current-cohort "$revision" block word
        else
          node --input-type=module - "$out" "$results" "$input" "$phase" <<'JS'
import { readFileSync } from "node:fs";
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const [build, results, input, phase] = process.argv.slice(2);
const kernels = WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(`${build}/v8/plain.wasm`)))
  .filter(({kind, name}) => kind === "function" && !name.startsWith("__")).map(({name}) => name);
reportStreams(results, {
  build, input, bufferPhase: Number(phase), sizes: [1048576], kernels,
  baselines: ["plain", "hand", "wago"], candidates: ["block", "word"],
  profiles: ["plain", "hand", "wago", "block", "word"],
});
JS
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
