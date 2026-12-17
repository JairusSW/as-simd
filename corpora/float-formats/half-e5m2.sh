#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/half-e5m2
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
profiles="plain scalar words mixed signed"

compile() {
  profile=$1
  source=$2
  destination=$3
  case "$profile" in
    plain) set -- --enable simd ;;
    scalar) set -- --disable simd --use AS_SIMD_HALF_E5M2_WORDS=0 ;;
    words) set -- --disable simd ;;
    mixed) set -- --enable simd --use AS_SIMD_HALF_E5M2_WORDS=2 ;;
    signed) set -- --enable simd --use AS_SIMD_HALF_E5M2_WORDS=3 ;;
  esac
  node_modules/.bin/asc "$source" --config none "$@" -O3 --exportRuntime -o "$destination"
}

case "${1:?build, verify, measure, report, build-auto, verify-auto, measure-auto, or report-auto}" in
  build)
    mkdir -p "$out/v8" "$out/jsc" "$out/wago"
    for profile in $profiles; do
      compile "$profile" corpora/float-formats/bench-half-e5m2.ts "$out/v8/$profile.wasm"
      cp "$out/v8/$profile.wasm" "$out/jsc/$profile.wasm"
      cp "$out/v8/$profile.wasm" "$out/wago/$profile.wasm"
    done
    node corpora/float-formats/input.mjs "$out/input.bin" fp8-convert
    if [ ! -x "$out/runner/wago" ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  verify)
    mkdir -p "$out/oracle"
    for profile in $profiles; do
      compile "$profile" corpora/float-formats/index.ts "$out/oracle/$profile.wasm"
      case "$profile" in
        scalar|words) features=all,-simd,-relaxed-simd ;;
        *) features=all,-relaxed-simd ;;
      esac
      wasm-tools validate --features "$features" "$out/v8/$profile.wasm"
      wasm-tools validate --features "$features" "$out/oracle/$profile.wasm"
    done
    node corpora/float-formats/check.mjs "$out/oracle/"*.wasm
    node corpora/float-formats/check-mx.mjs "$out/oracle/"*.wasm
    ;;
  build-auto)
    mkdir -p "$out/deploy"
    cp "$out/input.bin" "$out/deploy/input.bin"
    ln -sfn ../runner "$out/deploy/runner"
    for engine in v8 jsc wago; do
      mkdir -p "$out/deploy/$engine"
      cp "$out/$engine/plain.wasm" "$out/deploy/$engine/"
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/float-formats/bench-half-e5m2.ts --config none \
          --enable simd -O3 --exportRuntime --transform ./transform -o "$out/deploy/$engine/auto.wasm"
    done
    ;;
  verify-auto)
    mkdir -p "$out/deploy/oracle"
    for engine in v8 jsc wago; do
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/float-formats/index.ts --config none \
          --enable simd -O3 --exportRuntime --transform ./transform -o "$out/deploy/oracle/$engine.wasm"
      wasm-tools validate --features all,-relaxed-simd "$out/deploy/$engine/auto.wasm"
      wasm-tools validate --features all,-relaxed-simd "$out/deploy/oracle/$engine.wasm"
    done
    node corpora/float-formats/check.mjs "$out/deploy/oracle/"*.wasm
    node corpora/float-formats/check-mx.mjs "$out/deploy/oracle/"*.wasm
    ;;
  measure)
    export AS_SIMD_PAIRED_BASELINES="plain scalar"
    sh corpora/measure-paired-streams.sh "$out" float-formats-half-e5m2 "$revision" words mixed signed
    ;;
  measure-auto)
    export AS_SIMD_PAIRED_BASELINES=plain AS_SIMD_PAIRED_SIZES=1048576
    sh corpora/measure-paired-streams.sh "$out/deploy" float-formats-half-e5m2-auto "$revision" auto
    ;;
  report|report-auto)
    node --input-type=module - "$out" "$1" <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";

const automatic = process.argv[3] === "report-auto";
const build = process.argv[2] + (automatic ? "/deploy" : "");
const baselines = automatic ? ["plain"] : ["plain", "scalar"];
const candidates = automatic ? ["auto"] : ["words", "mixed", "signed"];
reportStreams(build + "/results", {
  build, baselines, candidates,
  kernels: ["f16ToE5M2", "f16ToE5M2Unsaturated"],
  profiles: [...baselines, ...candidates],
  sizes: automatic ? [1048576] : undefined,
});
JS
    ;;
  *) exit 2 ;;
esac
