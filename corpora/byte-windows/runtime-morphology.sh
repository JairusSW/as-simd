#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build, runner, measure, report, qualify, qualify-swar or qualify-rectangular}
out=${AS_SIMD_RUNTIME_MORPHOLOGY_DIR:-build/runtime-morphology/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
input="$out/input.bin"
sizes=${AS_SIMD_PAIRED_SIZES:-65536 1048576}
thresholds=${AS_SIMD_MORPHOLOGY_THRESHOLDS:-95 183}
baselines="plain control hand tree"
candidate=packed
suite=runtime-morphology
round=4194304
swar=${AS_SIMD_MORPHOLOGY_SWAR:-0}
rect=${AS_SIMD_MORPHOLOGY_RECTANGULAR:-0}
if [ "${AS_SIMD_MORPHOLOGY_DEFAULT:-0}" = 1 ]; then
  baselines="plain hand"
  candidate=default
  suite=runtime-morphology-default
fi
if [ "${AS_SIMD_MORPHOLOGY_NATIVE_PAIRS:-0}" = 1 ]; then
  baselines="plain hand tree packed"
  candidate=packed-pairs
  suite=runtime-morphology-native-pairs
fi
if [ "$swar" = 1 ]; then
  baselines="plain hand polyfill control words"
  candidate=pairs
  suite=runtime-morphology-swar
  round=1048576
fi
if [ "$rect" = 1 ]; then
  baselines="plain hand tree2 packed-pairs"
  candidate=tree4
  suite=runtime-morphology-rectangular
  if [ "${AS_SIMD_MORPHOLOGY_DEFAULT:-0}" = 1 ]; then
    baselines="plain hand"
    candidate=default
    suite=runtime-morphology-rectangular-default
  fi
fi

compile() (
  profile=$1
  dir=$2
  engine=$3
  shift 3
  schedule=0
  runtime=0
  hand=0
  simd=--enable
  source=runtime-morphology
  layout=0
  rectangular=0
  optimize=1
  if [ "$rect" = 1 ]; then source=rectangular-mask; fi
  if [ "$swar" = 1 ] && [ "$profile" != hand ]; then
    source=runtime-morphology-swar
    if [ "$profile" != plain ]; then simd=--disable; fi
  fi
  case "$profile" in
    plain) ;;
    hand) hand=1 ;;
    tree) schedule=tree4; runtime=1; set -- --transform ./transform "$@" ;;
    packed) schedule=packed4; set -- --transform ./transform "$@" ;;
    packed-pairs)
      if [ "$rect" = 1 ]; then rectangular=packed-pairs4; else schedule=packed-pairs4; fi
      set -- --transform ./transform "$@"
      ;;
    tree2|tree4) rectangular=$profile; set -- --transform ./transform "$@" ;;
    control) set -- --transform ./transform "$@" ;;
    polyfill) optimize=0; set -- --transform ./transform "$@" ;;
    words) layout=packed; set -- --transform ./transform "$@" ;;
    pairs) layout=pairs; set -- --transform ./transform "$@" ;;
    default)
      unset AS_SIMD_NATIVE_BINARY_MORPHOLOGY AS_SIMD_NATIVE_RUNTIME_MORPHOLOGY AS_SIMD_NATIVE_RECTANGULAR_MASK
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/byte-windows/$source.ts" \
        --config none --enable simd --exportRuntime --use HAND=0 -O3 --transform ./transform "$@" \
        -o "$dir/default.wasm" -t "$dir/default.wat"
      exit
      ;;
    *) exit 2 ;;
  esac
  if [ "$rect" = 1 ]; then
    unset AS_SIMD_NATIVE_BINARY_MORPHOLOGY AS_SIMD_NATIVE_RUNTIME_MORPHOLOGY
  else
    export AS_SIMD_NATIVE_BINARY_MORPHOLOGY="$schedule" AS_SIMD_NATIVE_RUNTIME_MORPHOLOGY="$runtime"
  fi
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_RECTANGULAR_MASK="$rectangular" \
    AS_SIMD_WORD_RUNTIME_MORPHOLOGY="$layout" AS_SIMD_OPTIMIZE="$optimize" \
    node_modules/.bin/asc "corpora/byte-windows/$source.ts" \
    --config none "$simd" simd --exportRuntime --use HAND="$hand" -O3 "$@" \
    -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  if [ "$simd" = --disable ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
  fi
)

case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      set --
      for profile in $baselines "$candidate"; do
        compile "$profile" "$dir" "$engine"
        case "$swar/$profile" in
          1/polyfill|1/control) ;; # These profiles may allocate from the Wasm heap.
          *) set -- "$@" "$dir/$profile.wasm" ;;
        esac
      done
      if [ "$rect" = 1 ]; then
        schedules="tree2 tree4 packed-pairs"
        if [ "$candidate" = default ]; then schedules=default; fi
        for profile in $schedules; do
          test "$(rg -c 'loop .*as-simd-native-windows$' "$dir/$profile.wat")" = 3
        done
        set -- --rectangles "$@"
      elif [ "$swar" = 1 ]; then
        for profile in words pairs; do
          test "$(rg -o 'RuntimeMorphology[0-9]+' "$dir/$profile.wat" | sort -u | wc -l | tr -d ' ')" = 3
        done
      else
        schedules="tree packed"
        if [ "$candidate" = default ]; then schedules=default; fi
        if [ "$candidate" = packed-pairs ]; then schedules="tree packed packed-pairs"; fi
        for profile in $schedules; do
          test "$(rg -c 'loop .*as-simd-native-windows$' "$dir/$profile.wat")" = 3
        done
        if [ "$candidate" = packed ] || [ "$arch/$engine/$candidate" = x64/jsc/default ]; then
          rg -q 'i8x16.bitmask' "$dir/$candidate.wat"
        fi
        if [ "$candidate" = packed-pairs ]; then
          rg -q 'i64.shr_u' "$dir/$candidate.wat"
          rg -q 'i8x16.bitmask' "$dir/$candidate.wat"
        fi
      fi
      node corpora/byte-windows/check-runtime-morphology.mjs "$@"
    done
    dir="$out/shared"
    mkdir -p "$dir"
    for profile in control "$candidate"; do
      compile "$profile" "$dir" v8 --enable threads --sharedMemory --maximumMemory 64
    done
    cmp "$dir/control.wasm" "$dir/$candidate.wasm"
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
  qualify-swar)
    test "$arch" = x64
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      (
        unset AS_SIMD_WORD_RUNTIME_MORPHOLOGY
        AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/byte-windows/runtime-morphology-swar.ts \
          --config none --disable simd --exportRuntime --use HAND=0 -O3 --transform ./transform -o "$dir/default-swar.wasm"
      )
      chosen=pairs
      if [ "$engine" = wago ]; then chosen=words; fi
      cmp "$dir/$chosen.wasm" "$dir/default-swar.wasm"
      node corpora/byte-windows/check-runtime-morphology.mjs "$dir/plain.wasm" "$dir/default-swar.wasm"
    done
    # Exercise the generic spelling under the same guard and code-shape checks.
    dir="$out/generic"
    mkdir -p "$dir"
    sed -e 's/i8x16\.gt_u/v128.gt<u8>/g' -e 's/i8x16\.le_s/v128.le<i8>/g' \
      -e 's/i8x16\.min_s/v128.min<i8>/g' -e 's/i8x16\.splat/v128.splat<i8>/g' \
      corpora/byte-windows/runtime-morphology-swar.ts > "$dir/input.ts"
    AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=v8 AS_SIMD_WORD_RUNTIME_MORPHOLOGY=pairs \
      node_modules/.bin/asc "$dir/input.ts" --config none --disable simd --exportRuntime \
      -O3 --transform ./transform -o "$dir/pairs.wasm" -t "$dir/pairs.wat"
    test "$(rg -o 'RuntimeMorphology[0-9]+' "$dir/pairs.wat" | sort -u | wc -l | tr -d ' ')" = 3
    node corpora/byte-windows/check-runtime-morphology.mjs "$out/v8/plain.wasm" "$dir/pairs.wasm"
    ;;
  qualify|qualify-rectangular)
    node --input-type=module - "$out" "${AS_SIMD_MORPHOLOGY_COMPARISON_DIR:-build/runtime-morphology/$arch}" "$arch" "$action" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [deployed, measured, arch, action] = process.argv.slice(2);
const rectangular = action === "qualify-rectangular";
const source = rectangular ? "rectangular-mask" : "runtime-morphology";
const read = file => readFileSync(file);
function functions(file) {
  const pattern = new RegExp(String.raw`^ \(func \$corpora/byte-windows/${source}/(\S+)[^\n]*\n[\s\S]*?^ \)$`, "gm");
  return new Map(Array.from(read(file).toString().matchAll(pattern), m => [m[1], m[0]]));
}
for (const engine of ["v8", "wago", "jsc"]) {
  const tree = rectangular ? "tree4" : "tree";
  const mixed = arch === "x64" && (engine === "jsc" || rectangular && engine === "wago");
  if (!mixed) {
    assert.ok(read(`${deployed}/${engine}/default.wasm`).equals(read(`${measured}/${engine}/${tree}.wasm`)), engine);
    continue;
  }
  const chosen = functions(`${deployed}/${engine}/default.wat`);
  const kernels = rectangular
    ? [["dilateMask5x3", tree], ["erodeMask5x5", engine === "wago" ? "packed-pairs" : tree],
      ["dilateMask9x3", engine === "jsc" ? "packed-pairs" : tree]]
    : [["dilateRuntime3", tree], ["erodeSignedRuntime5", tree], ["dilateRuntime9", "packed-pairs"]];
  for (const [name, profile] of kernels) {
    const expected = functions(`${measured}/${engine}/${profile}.wat`);
    assert.ok(expected.has(name), name);
    assert.equal(chosen.get(name), expected.get(name), name);
  }
}
console.log(`${arch} morphology defaults match the measured schedules.`);
JS
    ;;
  measure|report)
    for threshold in $thresholds; do
      for phase in ${AS_SIMD_MORPHOLOGY_PHASES:-0 1}; do
        results="$out/threshold-$threshold/phase-$phase"
        if [ "$action" = measure ]; then
          AS_SIMD_BYTE_THRESHOLD="$threshold" AS_SIMD_PAIRED_INPUT="$input" AS_SIMD_PAIRED_RESULTS="$results" \
            AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_SIZES="$sizes" AS_SIMD_PAIRED_BASELINES="$baselines" \
            AS_SIMD_PAIRED_JS_ROUND_BYTES="$round" \
            sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" "$candidate"
        else
          printf '\n### Cutoff %s, phase %s\n\n' "$threshold" "$phase"
          node --input-type=module - "$out" "$results" "$input" "$phase" "$threshold" "$baselines" "$candidate" "$round" "$rect" $sizes <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const [build, results, input, phase, threshold, baselineList, candidate, round, rectangular, ...sizes] = process.argv.slice(2);
const baselines = baselineList.split(" ");
const options = {
  build, input, bufferPhase: Number(phase), byteThreshold: Number(threshold), sizes: sizes.map(Number),
  jsRoundBytes: Number(round), wagoRoundBytes: Number(round),
  baselines, candidates: [candidate], profiles: [...baselines, candidate],
  kernels: rectangular === "1" ? ["dilateMask5x3", "erodeMask5x5", "dilateMask9x3"] :
    ["dilateRuntime3", "erodeSignedRuntime5", "dilateRuntime9"],
};
reportStreams(results, options);
if (rectangular === "1" && candidate === "tree4") {
  console.log("\nWago direct packed-mask comparisons\n");
  reportStreams(results, { ...options, engines: ["wago"], candidates: ["packed-pairs"],
    baselines: ["plain", "hand", "tree4"] });
}
if (candidate === "pairs") {
  console.log("\nWago selected SWAR schedule\n");
  reportStreams(results, { ...options, engines: ["wago"], candidates: ["words"],
    baselines: ["plain", "polyfill", "control"] });
}
JS
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
