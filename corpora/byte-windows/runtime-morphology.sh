#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build, runner, measure or report}
out=${AS_SIMD_RUNTIME_MORPHOLOGY_DIR:-build/runtime-morphology/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
input="$out/input.bin"
sizes=${AS_SIMD_PAIRED_SIZES:-65536 1048576}
thresholds=${AS_SIMD_MORPHOLOGY_THRESHOLDS:-95 183}
baselines="plain control hand tree"

compile() (
  profile=$1
  dir=$2
  engine=$3
  shift 3
  schedule=0
  runtime=0
  hand=0
  case "$profile" in
    plain) ;;
    hand) hand=1 ;;
    tree) schedule=tree4; runtime=1; set -- --transform ./transform "$@" ;;
    packed) schedule=packed4; set -- --transform ./transform "$@" ;;
    control) set -- --transform ./transform "$@" ;;
    *) exit 2 ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_BINARY_MORPHOLOGY="$schedule" \
    AS_SIMD_NATIVE_RUNTIME_MORPHOLOGY="$runtime" node_modules/.bin/asc corpora/byte-windows/runtime-morphology.ts \
    --config none --enable simd --exportRuntime --use HAND="$hand" -O3 "$@" \
    -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
)

case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $baselines packed; do compile "$profile" "$dir" "$engine"; done
      for profile in tree packed; do
        test "$(rg -c 'loop .*as-simd-native-windows$' "$dir/$profile.wat")" = 3
      done
      test "$(rg -c 'i8x16.bitmask' "$dir/packed.wat")" -gt 0
      node corpora/byte-windows/check-runtime-morphology.mjs \
        "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/tree.wasm" "$dir/packed.wasm"
    done
    dir="$out/shared"
    mkdir -p "$dir"
    for profile in control packed; do
      compile "$profile" "$dir" v8 --enable threads --sharedMemory --maximumMemory 64
    done
    cmp "$dir/control.wasm" "$dir/packed.wasm"
    node --input-type=module - "$input" <<'JS'
import { writeFileSync } from "node:fs";
const image = new Uint8Array(1048576);
let state = 0x2ab790bb;
for (let i = 0; i < image.length; ++i) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  const background = ((i >> 5) + (i >> 11) * 17) & 255;
  image[i] = Math.min(255, Math.max(0, background + (state & 31) - 15));
}
writeFileSync(process.argv[2], image);
JS
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision" ;;
  measure|report)
    for threshold in $thresholds; do
      for phase in ${AS_SIMD_MORPHOLOGY_PHASES:-0 1}; do
        results="$out/threshold-$threshold/phase-$phase"
        if [ "$action" = measure ]; then
          AS_SIMD_BYTE_THRESHOLD="$threshold" AS_SIMD_PAIRED_INPUT="$input" AS_SIMD_PAIRED_RESULTS="$results" \
            AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_SIZES="$sizes" AS_SIMD_PAIRED_BASELINES="$baselines" \
            sh corpora/measure-paired-streams.sh "$out" runtime-morphology "$revision" packed
        else
          printf '\n### Cutoff %s, phase %s\n\n' "$threshold" "$phase"
          node --input-type=module - "$out" "$results" "$input" "$phase" "$threshold" "$baselines" $sizes <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const [build, results, input, phase, threshold, baselineList, ...sizes] = process.argv.slice(2);
const baselines = baselineList.split(" ");
reportStreams(results, {
  build, input, bufferPhase: Number(phase), byteThreshold: Number(threshold), sizes: sizes.map(Number),
  baselines, candidates: ["packed"], profiles: [...baselines, "packed"],
  kernels: ["dilateRuntime3", "erodeSignedRuntime5", "dilateRuntime9"],
});
JS
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
