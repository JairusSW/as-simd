#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, modules, verify, or measure}
arch=${2:?arm64 or x64}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
suite=captured-shifts
if [ "${AS_SIMD_CAPTURE_REPAIRED_COMPARE:-0}" = 1 ]; then suite=repaired-compare; fi
if [ "${AS_SIMD_CAPTURE_PACKED_LIMITS:-0}" = 1 ]; then suite=packed-limits; fi
if [ "${AS_SIMD_CAPTURE_FLOAT_LIMITS:-0}" = 1 ]; then suite=float-limits; fi
if [ "${AS_SIMD_CAPTURE_FLOAT_PAIRS:-0}" = 1 ]; then suite=float-pairs; fi
if [ "${AS_SIMD_CAPTURE_NATIVE_FLOAT_PAIRS:-0}" = 1 ]; then suite=native-float-pairs; fi
out="build/$suite/$arch"
runner_suite=captured-shifts
case "$suite" in
  packed-limits|float-limits|float-pairs) runner_suite=packed-limits ;;
  native-float-pairs) runner_suite=native-float-pairs ;;
esac
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
kernel_bodies() {
  awk '/^ \(func .*\/((pcm|luma)MixedGate|pcmChannelLimits|pixelKeys|signedPixelFlags) / { body=1 }
    /^ \)/ { body=0 } body' "$1"
}
compile() {
  simd=$1
  artifact=$2
  shift 2
  source="$out/index.ts"
  if [ "$suite" = native-float-pairs ] && [ "${artifact##*/}" = hand ]; then
    source=corpora/extended-narrow-masks/float-pairs-hand.ts
  fi
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    node_modules/.bin/asc "$source" --config none "--$simd" simd \
    --initialMemory 8 --exportRuntime --use HAND=0 -O3 "$@" \
    -o "$artifact.wasm" -t "$artifact.wat"
}
case "$action" in
  build|modules)
    mkdir -p "$out"
    profiles="plain control auto"
    # Preserve the source analysis context while limiting timing to the two
    # kernels that can use captured shift inputs.
    if [ "$suite" = native-float-pairs ]; then
      cp corpora/extended-narrow-masks/float-pairs.ts "$out/index.ts"
      profiles="plain control hand auto"
    elif [ "$runner_suite" = packed-limits ]; then
      cp "corpora/extended-narrow-masks/$suite.ts" "$out/index.ts"
    else
      sed -E 's/^export function (pcmChannelLimits|pixelKeys|signedPixelFlags)\(/function \1(/' \
        corpora/extended-narrow-masks/index.ts > "$out/index.ts"
    fi
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
        shifts=1
        repaired=0
        limits=0
        float_limits=0
        float_pairs=0
        native_float_pairs=0
        simd=disable
        set -- --transform ./transform
        if [ "$profile" = plain ] || [ "$profile" = hand ]; then
          simd=enable
          set --
        elif [ "$suite" = native-float-pairs ]; then
          simd=enable
          if [ "$profile" = auto ]; then native_float_pairs=1; fi
        elif [ "$suite" = repaired-compare ]; then
          if [ "$profile" = auto ]; then repaired=1; fi
        elif [ "$suite" = packed-limits ]; then
          if [ "$profile" = auto ]; then limits=1; fi
        elif [ "$suite" = float-limits ]; then
          limits=1
          repaired=1
          if [ "$profile" = auto ]; then float_limits=1; fi
        elif [ "$suite" = float-pairs ]; then
          limits=1
          repaired=1
          float_limits=1
          if [ "$profile" = auto ]; then float_pairs=1; fi
        elif [ "$profile" = control ]; then
          shifts=0
        fi
        (
          export AS_SIMD_WORD_CAPTURED_SHIFTS="$shifts" AS_SIMD_WORD_REPAIRED_COMPARE="$repaired"
          export AS_SIMD_WORD_PACKED_LIMITS="$limits" AS_SIMD_EXTENDED_NARROW_MASKS=1
          export AS_SIMD_WORD_PACKED_FLOAT_LIMITS="$float_limits"
          export AS_SIMD_WORD_FLOAT_PAIRS="$float_pairs"
          export AS_SIMD_NATIVE_FLOAT_PAIRS="$native_float_pairs"
          compile "$simd" "$dir/$profile" "$@"
        )
      done
      for profile in control auto; do
        if [ "$suite" != native-float-pairs ] && grep -Eq '^[[:space:]]+(v128|[if][0-9]+x[0-9]+)\.' "$dir/$profile.wat"; then
          echo "$dir/$profile.wasm contains SIMD instructions" >&2
          exit 1
        fi
      done
      if [ "$suite" = captured-shifts ]; then
        kernel_bodies "$dir/control.wat" | grep -Eq 'call .*/__new'
      elif cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
        echo "$dir/auto.wasm did not change under $suite" >&2
        exit 1
      fi
      if kernel_bodies "$dir/auto.wat" | grep -Eq 'call .*/__new'; then
        echo "$dir/auto.wasm still allocates vector objects" >&2
        exit 1
      fi
      case "$suite" in
        float-limits|float-pairs)
          if kernel_bodies "$dir/auto.wat" | grep -Eq '^[[:space:]]+f32\.'; then
            echo "$dir/auto.wasm still uses f32 instructions in the comparison kernels" >&2
            exit 1
          fi
          ;;
        native-float-pairs)
          if grep -Eq 'f32x4\.convert_i32x4_[su]|i16x8\.narrow_i32x4_s' "$dir/auto.wat"; then
            echo "$dir/auto.wasm still widens halfword comparisons" >&2
            exit 1
          fi
          ;;
      esac
      set -- "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm"
      if [ "$suite" = native-float-pairs ]; then set -- "$@" "$dir/hand.wasm"; fi
      node corpora/check.mjs "$@"
      node corpora/stream-order/traps.mjs --prime-heap "$@"
    done
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
const bytes = Buffer.alloc(65536);
let state = 0x2c1b3c6d;
const next = () => state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
for (let i = 0; i < 16384; i++) next();
for (let offset = 0; offset < bytes.length; offset += 2) bytes.writeUInt16LE(next() >>> 16, offset);
writeFileSync(process.argv[2], bytes);
JS
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    baselines="plain control"
    if [ "$suite" = native-float-pairs ]; then baselines="plain control hand"; fi
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" AS_SIMD_PAIRED_BASELINES="$baselines" \
        sh corpora/measure-paired-streams.sh "$out" "$runner_suite" "$revision" auto
    done
    ;;
  verify)
    if [ "$suite" = native-float-pairs ]; then
      unset AS_SIMD_NATIVE_FLOAT_PAIRS
      for engine in v8 jsc wago; do
        dir="$out/$engine"
        compile enable "$dir/default" --transform ./transform
        node corpora/check.mjs "$dir/plain.wasm" "$dir/default.wasm"
        node --input-type=module - "$dir" "$arch" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, arch] = process.argv.slice(2);
const load = profile => b.readBinary(readFileSync(`${dir}/${profile}.wasm`));
const [current, control, fused] = ["default", "control", "auto"].map(load);
const body = (module, name) => {
  const binding = b.getExportInfo(module.getExport(name));
  const info = b.getFunctionInfo(module.getFunction(binding.value));
  return [info.vars, b.emitText(info.body)];
};
for (const name of ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"]) {
  const expected = arch === "x64" && name === "signedPixelFlags" ? fused : control;
  assert.deepEqual(body(current, name), body(expected, name), `${dir}/${name}`);
}
console.log(`${dir} defaults match the separately timed same-sign controls and mixed-sign schedule.`);
JS
      done
      exit
    fi
    unset AS_SIMD_WORD_CAPTURED_SHIFTS AS_SIMD_WORD_REPAIRED_COMPARE AS_SIMD_EXTENDED_NARROW_MASKS AS_SIMD_WORD_PACKED_LIMITS
    unset AS_SIMD_WORD_PACKED_FLOAT_LIMITS
    unset AS_SIMD_WORD_FLOAT_PAIRS
    if [ "$suite" != float-pairs ]; then export AS_SIMD_WORD_FLOAT_PAIRS=0; fi
    if [ "$suite" != float-limits ] && [ "$suite" != float-pairs ]; then
      export AS_SIMD_WORD_PACKED_FLOAT_LIMITS=0
      if [ "$suite" != packed-limits ]; then export AS_SIMD_WORD_PACKED_LIMITS=0; fi
    fi
    if [ "$suite" = captured-shifts ]; then
      export AS_SIMD_WORD_REPAIRED_COMPARE=0 AS_SIMD_EXTENDED_NARROW_MASKS=1
    fi
    for engine in v8 jsc wago; do
      compile disable "$out/$engine/default" --transform ./transform
      cmp "$out/$engine/auto.wasm" "$out/$engine/default.wasm"
      echo "Default $arch/$engine matches the timed $suite module."
    done
    ;;
  *) exit 2 ;;
esac
