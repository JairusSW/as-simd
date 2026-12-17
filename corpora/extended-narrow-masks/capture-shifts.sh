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
out="build/$suite/$arch"
runner_suite=captured-shifts
case "$suite" in packed-limits|float-limits|float-pairs) runner_suite=packed-limits ;; esac
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
kernel_bodies() {
  awk '/^ \(func .*\/((pcm|luma)MixedGate|pcmChannelLimits|pixelKeys|signedPixelFlags) / { body=1 }
    /^ \)/ { body=0 } body' "$1"
}
compile() {
  simd=$1
  artifact=$2
  shift 2
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    node_modules/.bin/asc "$out/index.ts" --config none "--$simd" simd \
    --initialMemory 8 --exportRuntime --use HAND=0 -O3 "$@" \
    -o "$artifact.wasm" -t "$artifact.wat"
}
case "$action" in
  build|modules)
    mkdir -p "$out"
    # Preserve the source analysis context while limiting timing to the two
    # kernels that can use captured shift inputs.
    if [ "$runner_suite" = packed-limits ]; then
      cp "corpora/extended-narrow-masks/$suite.ts" "$out/index.ts"
    else
      sed -E 's/^export function (pcmChannelLimits|pixelKeys|signedPixelFlags)\(/function \1(/' \
        corpora/extended-narrow-masks/index.ts > "$out/index.ts"
    fi
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control auto; do
        shifts=1
        repaired=0
        limits=0
        float_limits=0
        float_pairs=0
        simd=disable
        set -- --transform ./transform
        if [ "$profile" = plain ]; then
          simd=enable
          set --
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
          compile "$simd" "$dir/$profile" "$@"
        )
      done
      for profile in control auto; do
        if grep -Eq '^[[:space:]]+(v128|[if][0-9]+x[0-9]+)\.' "$dir/$profile.wat"; then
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
      esac
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm"
      node corpora/stream-order/traps.mjs --prime-heap "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm"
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
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" AS_SIMD_PAIRED_BASELINES="plain control" \
        sh corpora/measure-paired-streams.sh "$out" "$runner_suite" "$revision" auto
    done
    ;;
  verify)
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
