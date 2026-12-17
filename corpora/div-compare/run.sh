#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, modules, measure or verify}
arch=${2:?arm64 or x64}
corpus=${3:-div-compare}
case "$corpus" in
  div-compare) suite=div-gates ;;
  affine-compare) suite=affine-gates ;;
  float-range) suite=float-ranges ;;
  round-compare) suite=round-gates ;;
  dynamic-round-compare) suite=dynamic-round-gates ;;
  int-float-compare) suite=int-float-gates ;;
  int-float-pairs) suite=int-float-pairs ;;
  extended-narrow-masks) suite=extended-narrow-masks ;;
  lane-intervals) suite=lane-intervals ;;
  *) exit 2 ;;
esac
out=build/$corpus/$arch
if [ "$corpus" = extended-narrow-masks ] && [ "${AS_SIMD_MASK_SWAR_CAPTURE:-0}" = 1 ]; then
  out="$out/swar"
fi
if [ "$corpus" = dynamic-round-compare ] && [ "${AS_SIMD_DYNAMIC_ROUND_SWAR:-0}" = 1 ]; then
  out="$out/swar"
fi
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build|modules)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        set -- --transform ./transform
        source="corpora/$corpus/index.ts"
        hand=0
        divisions=0
        affine=0
        ranges=0
        rounds=0
        casts=0
        intervals=0
        castPairs=0
        extendedMasks=0
        roundedMasks=0
        case "$corpus" in affine-compare|round-compare|int-float-compare) divisions=1 ;; esac
        if [ "$corpus" = round-compare ] || [ "$corpus" = int-float-compare ]; then
          affine=1
          if [ "$arch/$engine" = arm64/jsc ]; then affine=0; fi
        fi
        if [ "$corpus" = int-float-compare ]; then rounds=1; fi
        if [ "$corpus" = lane-intervals ] && [ "$arch/$engine" != arm64/jsc ]; then casts=1; fi
        if [ "$corpus" = extended-narrow-masks ]; then casts=1; fi
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          auto)
            divisions=1
            if [ "$corpus" = affine-compare ]; then affine=1; fi
            if [ "$corpus" = float-range ]; then ranges=1; fi
            if [ "$corpus" = round-compare ]; then rounds=1; fi
            if [ "$corpus" = dynamic-round-compare ]; then rounds=1; fi
            if [ "$corpus" = int-float-compare ]; then casts=1; fi
            if [ "$corpus" = lane-intervals ]; then intervals=1; fi
            if [ "$corpus" = int-float-pairs ]; then castPairs=1; fi
            if [ "$corpus" = extended-narrow-masks ]; then
              extendedMasks=1
              if [ "${AS_SIMD_MASK_SWAR_CAPTURE:-0}" != 1 ]; then casts=0; fi
            fi
            ;;
        esac
        simd=enable
        if [ "$corpus" = dynamic-round-compare ]; then
          if [ "$profile" = hand ]; then source="corpora/$corpus/hand.ts"; fi
          if [ "${AS_SIMD_DYNAMIC_ROUND_SWAR:-0}" = 1 ] && { [ "$profile" = auto ] || [ "$profile" = control ]; }; then
            simd=disable
            rounds=0
            if [ "$profile" = auto ]; then roundedMasks=1; fi
          fi
        fi
        if [ "${AS_SIMD_MASK_SWAR_CAPTURE:-0}" = 1 ] && [ "$corpus" = extended-narrow-masks ] && [ "$profile" != plain ]; then
          simd=disable
          set -- --transform ./transform
        fi
        if [ "$corpus" = extended-narrow-masks ]; then set -- "$@" --initialMemory 8; fi
        AS_SIMD_DIV_COMPARISONS="$divisions" AS_SIMD_AFFINE_COMPARISONS="$affine" AS_SIMD_FLOAT_RANGES="$ranges" \
          AS_SIMD_ROUND_COMPARISONS="$rounds" AS_SIMD_INT_FLOAT_COMPARISONS="$casts" \
          AS_SIMD_LANE_INTERVALS="$intervals" AS_SIMD_INT_FLOAT_PAIRS="$castPairs" \
          AS_SIMD_EXTENDED_NARROW_MASKS="$extendedMasks" AS_SIMD_WORD_ROUNDED_MASKS="$roundedMasks" \
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "$source" --config none "--$simd" simd --exportRuntime \
          --use "HAND=$hand" -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$simd" = disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        else
          wasm-tools validate "$dir/$profile.wasm"
        fi
      done
      case "$corpus" in
        div-compare) expensive='\bf(32x4|64x2)\.div\b' ;;
        affine-compare) expensive='\bf(32x4|64x2)\.(div|sqrt)\b' ;;
        float-range) expensive='\bf(32(x4)?|64(x2)?)\.(le|lt|ge|gt)\b' ;;
        round-compare) expensive='\bf(32x4|64x2)\.(floor|ceil|trunc|nearest|div)\b' ;;
        dynamic-round-compare)
          expensive='\bf(32x4|64x2)\.(floor|trunc)|\bf64x2\.ceil\b'
          if [ "${AS_SIMD_DYNAMIC_ROUND_SWAR:-0}" = 1 ]; then
            expensive=''
            test "$(rg -o 'RoundedMask[0-9]+' "$dir/auto.wat" | sort -u | wc -l | tr -d ' ')" = 4
          fi
          ;;
        int-float-compare|int-float-pairs) expensive='\bf(32(x4)?|64(x2)?)\.convert[_a-z0-9]+\b' ;;
        extended-narrow-masks) expensive='^[[:space:]]+i(8x16|16x8)\.narrow_i(16x8|32x4)_s[[:space:]]*$' ;;
        lane-intervals) expensive='' ;;
      esac
      if [ -n "$expensive" ]; then
        rg -q "$expensive" "$dir/plain.wat"
        if rg -q "$expensive" "$dir/auto.wat"; then
          echo "$dir/auto.wasm retained an instruction matched by $expensive" >&2
          exit 1
        fi
        if [ "$corpus" = extended-narrow-masks ]; then
          if [ "${AS_SIMD_MASK_SWAR_CAPTURE:-0}" = 1 ]; then
            if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
              echo "$dir/auto.wasm did not apply a packed comparison rewrite" >&2
              exit 1
            fi
          elif rg -q '^[[:space:]]+f32x4\.convert_i32x4_s[[:space:]]*$' "$dir/auto.wat"; then
            echo "$dir/auto.wasm retained a conversion inside the packed comparison" >&2
            exit 1
          fi
        fi
      elif [ "$corpus" != dynamic-round-compare ]; then
        rg -q '\bi32x4\.add\b' "$dir/auto.wat"
        rg -q '\bi64x2\.add\b' "$dir/auto.wat"
        if [ "$arch/$engine" != arm64/jsc ] && rg -q '\bf64x2\.convert_low_i32x4_u\b' "$dir/auto.wat"; then
          echo "$dir/auto.wasm retained the cached position conversion" >&2
          exit 1
        fi
      fi
      if [ "$corpus" = dynamic-round-compare ]; then
        if [ "${AS_SIMD_DYNAMIC_ROUND_SWAR:-0}" != 1 ]; then rg -q '\bf32x4\.ceil\b' "$dir/auto.wat"; fi
        node corpora/dynamic-round-compare/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      fi
      if [ "$corpus" = float-range ] && rg -q '\bf32\.load\b' "$dir/auto.wat"; then
        echo "$dir/auto.wasm retained a separate floating-point indicator load" >&2
        exit 1
      fi
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      if [ "$corpus" = extended-narrow-masks ] || { [ "$corpus" = dynamic-round-compare ] && [ "${AS_SIMD_DYNAMIC_ROUND_SWAR:-0}" = 1 ]; }; then
        node corpora/stream-order/traps.mjs --prime-heap "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      else
        node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      fi
      if [ "$corpus" = affine-compare ]; then
        node corpora/affine-compare/check-boundaries.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      fi
    done
    if [ "$corpus" = div-compare ]; then
      for profile in plain auto; do
        set --
        if [ "$profile" = auto ]; then set -- --transform ./transform; fi
        AS_SIMD_DIV_COMPARISONS=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
          node_modules/.bin/asc corpora/div-compare/scalar.ts --config none --disable simd --exportRuntime \
          -O3 "$@" -o "$out/scalar-$profile.wasm" -t "$out/scalar-$profile.wat"
      done
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/scalar-auto.wasm"
      if rg -q '\bf(32|64)\.div\b' "$out/scalar-auto.wat"; then
        echo 'The scalar-only build retained a division' >&2
        exit 1
      fi
      node corpora/check.mjs "$out/scalar-plain.wasm" "$out/scalar-auto.wasm"
    fi
    if [ "$corpus" = round-compare ]; then
      for profile in plain auto; do
        set --
        if [ "$profile" = auto ]; then set -- --transform ./transform; fi
        AS_SIMD_ROUND_COMPARISONS=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
          node_modules/.bin/asc corpora/round-compare/scalar.ts --config none --disable simd --exportRuntime \
          -O3 "$@" -o "$out/scalar-$profile.wasm" -t "$out/scalar-$profile.wat"
      done
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/scalar-auto.wasm"
      if rg -q '\bf(32|64)\.(nearest|ceil)\b' "$out/scalar-auto.wat"; then
        echo 'The scalar-only build retained a rounding instruction' >&2
        exit 1
      fi
      node corpora/check.mjs "$out/scalar-plain.wasm" "$out/scalar-auto.wasm"
    fi
    if [ "$corpus" = dynamic-round-compare ]; then
      for profile in plain auto; do
        set --
        if [ "$profile" = auto ]; then set -- --transform ./transform; fi
        AS_SIMD_ROUND_COMPARISONS=1 node_modules/.bin/asc "corpora/$corpus/scalar.ts" --config none --disable simd \
          -O3 "$@" -o "$out/scalar-$profile.wasm" -t "$out/scalar-$profile.wat"
      done
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/scalar-auto.wasm"
      if rg -q '\bf64\.ceil\b' "$out/scalar-auto.wat"; then
        echo 'The scalar-only build retained the arrival rounding' >&2
        exit 1
      fi
      rg -q '\bf32\.floor\b' "$out/scalar-auto.wat"
      rg -q '\bf64\.floor\b' "$out/scalar-auto.wat"
      node corpora/dynamic-round-compare/check.mjs --scalar "$out/scalar-plain.wasm" "$out/scalar-auto.wasm"
    fi
    if [ "$corpus" = float-range ] || [ "$corpus" = int-float-compare ]; then
      for option in 0 1; do
        AS_SIMD_FLOAT_RANGES="$option" AS_SIMD_INT_FLOAT_COMPARISONS="$option" \
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
          node_modules/.bin/asc "corpora/$corpus/index.ts" --config none --disable simd --exportRuntime \
          --use HAND=0 -O3 --transform ./transform -o "$out/swar-$option.wasm"
        wasm-tools validate --features all,-simd,-relaxed-simd "$out/swar-$option.wasm"
      done
      node corpora/check.mjs "$out/v8/plain.wasm" "$out/swar-0.wasm" "$out/swar-1.wasm"
    fi
    if [ "$corpus" = lane-intervals ] || [ "$corpus" = int-float-pairs ]; then
      AS_SIMD_LANE_INTERVALS=1 AS_SIMD_INT_FLOAT_PAIRS=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
        node_modules/.bin/asc "corpora/$corpus/index.ts" --config none --disable simd --exportRuntime \
        --use HAND=0 -O3 --transform ./transform -o "$out/swar.wasm"
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/swar.wasm"
      node corpora/check.mjs "$out/v8/plain.wasm" "$out/swar.wasm"
    fi
    node --input-type=module - "$out/input.bin" "$corpus" <<'JS'
import { writeFileSync } from "node:fs";
const bytes = new Uint8Array(65536);
const view = new DataView(bytes.buffer);
let state = 0x2c1b3c6d;
function next() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state / 0x100000000;
}
for (let offset = 0; offset < bytes.length; offset += 16) {
  view.setFloat32(offset, next() * 8 - 4, true);
  view.setFloat32(offset + 4, next() * 8 - 4, true);
  view.setFloat64(offset + 8, next() * 1400 - 200, true);
}
if (process.argv[3] === "float-range") {
  const edges32 = [0, -0, 0.25, 4, -2, 2, Infinity, -Infinity, NaN];
  const edges64 = [-12, -1.5, -Infinity, -0, NaN, 0];
  for (let i = 0; i < edges32.length; i++) {
    view.setFloat32(16 * i, edges32[i], true);
    view.setFloat32(16 * i + 4, -edges32[i], true);
    view.setFloat64(16 * i + 8, edges64[i % edges64.length], true);
  }
}
if (process.argv[3] === "round-compare") {
  const edges32 = [0x3effffff, 0x3f000000, 0x3f000001, 0x40780000, 0x40780001, 0x40780002, 0x7fc00000];
  const edges64 = [2999.9999999999995, 3000, 3000.0000000000005, -Infinity, Infinity, NaN];
  for (let i = 0; i < edges32.length; i++) {
    view.setUint32(16 * i, edges32[i], true);
    view.setUint32(16 * i + 4, edges32[i] ^ 0x80000000, true);
    view.setFloat64(16 * i + 8, edges64[i % edges64.length], true);
  }
}
if (process.argv[3] === "int-float-compare" || process.argv[3] === "int-float-pairs") {
  for (let offset = 0; offset < bytes.length; offset += 4) view.setUint32(offset, next() * 0x100000000, true);
  const edges32 = [0, 0xffffffff, 16777216, 16777217, 16777218, -16777215, -16777216, -16777217, 2999, 3000];
  const edges64 = [9007199254740992n, 9007199254740993n, 9007199254740994n, 0n, (1n << 64n) - 1n];
  for (let i = 0; i < edges32.length; i++) {
    view.setBigUint64(16 * i, edges64[i % edges64.length], true);
    view.setUint32(16 * i + 8, edges32[i], true);
    view.setUint32(16 * i + 12, ~edges32[i], true);
  }
}
if (process.argv[3] === "lane-intervals") {
  for (let offset = 0; offset < bytes.length; offset += 4) view.setUint32(offset, next() * 0x100000000, true);
  const edges = [-300n, -100n, -99n, 20n, 21n, 0n, -1n, 9007199254740992n, 9007199254740993n,
    9007199254741248n, 9007199254741249n];
  for (let i = 0; i < edges.length; i++) {
    view.setBigUint64(16 * i, BigInt.asUintN(64, edges[i]), true);
    view.setBigUint64(16 * i + 8, BigInt.asUintN(64, edges[(i + 3) % edges.length]), true);
  }
}
if (process.argv[3] === "extended-narrow-masks") {
  for (let offset = 0; offset < bytes.length; offset += 2) view.setUint16(offset, next() * 65536, true);
}
writeFileSync(process.argv[2], bytes);
JS
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" auto
    ;;
  verify)
    unset AS_SIMD_DIV_COMPARISONS
    unset AS_SIMD_AFFINE_COMPARISONS
    unset AS_SIMD_FLOAT_RANGES
    unset AS_SIMD_ROUND_COMPARISONS
    unset AS_SIMD_INT_FLOAT_COMPARISONS
    unset AS_SIMD_INT_FLOAT_PAIRS
    unset AS_SIMD_EXTENDED_NARROW_MASKS
    unset AS_SIMD_LANE_INTERVALS
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      if [ "$corpus" = extended-narrow-masks ]; then
        simd=enable
        if [ "${AS_SIMD_MASK_SWAR_CAPTURE:-0}" = 1 ]; then simd=disable; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
          "corpora/$corpus/index.ts" --config none "--$simd" simd --initialMemory 8 --exportRuntime \
          --use HAND=0 -O3 --transform ./transform -o "$dir/default.wasm"
        if [ "$simd" = enable ]; then
          cmp "$dir/auto.wasm" "$dir/default.wasm"
        else
          node corpora/check.mjs "$dir/plain.wasm" "$dir/default.wasm"
        fi
        continue
      fi
      if [ "$corpus" = dynamic-round-compare ] && [ "${AS_SIMD_DYNAMIC_ROUND_SWAR:-0}" = 1 ]; then
        unset AS_SIMD_WORD_ROUNDED_MASKS
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
          "corpora/$corpus/index.ts" --config none --disable simd --exportRuntime \
          -O3 --transform ./transform -o "$dir/default.wasm"
        cmp "$dir/auto.wasm" "$dir/default.wasm"
        continue
      fi
      measured=auto
      case "$corpus/$arch/$engine" in
        lane-intervals/x64/jsc|lane-intervals/x64/wago) ;;
        lane-intervals/*/*) measured=control ;;
        affine-compare/arm64/jsc) measured=control ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
        "corpora/$corpus/index.ts" --config none --enable simd --exportRuntime \
        --use HAND=0 -O3 --transform ./transform -o "$dir/default.wasm" -t "$dir/default.wat"
      if [ "$corpus" = float-range ]; then
        node corpora/div-compare/verify-functions.mjs "$corpus" "$dir" validatedGain symmetricLimit depthWindow
      elif [ "$corpus/$arch/$engine" = round-compare/x64/jsc ]; then
        node corpora/div-compare/verify-functions.mjs "$corpus" "$dir" quantizedGain
      elif [ "$corpus/$arch/$engine" = int-float-compare/arm64/jsc ]; then
        node corpora/div-compare/verify-functions.mjs "$corpus" "$dir" counterDisplayGate signedGridGate positionBins
      elif [ "$corpus/$arch/$engine" = int-float-compare/x64/wago ]; then
        node corpora/div-compare/verify-functions.mjs "$corpus" "$dir" signedGridGate
      else
        cmp "$dir/$measured.wasm" "$dir/default.wasm"
      fi
    done
    case "$corpus" in
      div-compare) scalar32=div; scalar64=div ;;
      round-compare) scalar32=nearest; scalar64=ceil ;;
      *) exit ;;
    esac
    for simd in enable disable; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 node_modules/.bin/asc \
        "corpora/$corpus/scalar.ts" --config none "--$simd" simd --exportRuntime \
        -O3 --transform ./transform -t "$out/scalar-default-$simd.wat"
      rg -q "\bf32\.$scalar32\b" "$out/scalar-default-$simd.wat"
      rg -q "\bf64\.$scalar64\b" "$out/scalar-default-$simd.wat"
    done
    ;;
  *) exit 2 ;;
esac
