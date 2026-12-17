#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-widened-arithmetic}
case "$suite" in
  widened-arithmetic)
    source=corpora/widened-arithmetic/index.ts
    instructions="i32x4.extmul_low_i16x8_s i64x2.extmul_high_i32x4_u i16x8.extadd_pairwise_i8x16_u i32x4.extadd_pairwise_i16x8_s"
    ;;
  widened-paired-products)
    source=corpora/widened-arithmetic/paired-products.ts
    instructions=i32x4.dot_i16x8_s
    ;;
  widened-coefficients)
    source=corpora/widened-arithmetic/coefficients.ts
    instructions="i32x4.extmul_low_i16x8_s i64x2.extmul_high_i32x4_u i64x2.extmul_low_i32x4_s"
    ;;
  weighted-average)
    source=corpora/widened-arithmetic/weighted-average.ts
    instructions="i8x16.avgr_u i16x8.avgr_u"
    ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in plain control auto hand; do
    enabled=0; hand=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      auto) enabled=1 ;;
      hand) hand=1; set -- ;;
    esac
    weighted=0
    coefficients=0
    if [ "$suite" = weighted-average ]; then enabled=1; fi
    if [ "$suite/$profile" = weighted-average/auto ]; then weighted=1; fi
    if [ "$suite" = widened-coefficients ]; then
      enabled=1
      if [ "$profile" = auto ]; then coefficients=1; fi
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WIDENED_ARITHMETIC="$enabled" \
      AS_SIMD_WEIGHTED_AVERAGE="$weighted" AS_SIMD_WIDENED_PRODUCTS_COEFFICIENTS="$coefficients" \
      node_modules/.bin/asc "$source" --config none -O3 --enable simd --exportRuntime \
      --use "HAND=$hand" "$@" -o "$out/$profile.wasm"
  done
  check=check
  if [ "$suite" = weighted-average ]; then check=check-weighted-average; fi
  node "corpora/widened-arithmetic/$check.mjs" "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
  node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
  wasm-tools print "$out/auto.wasm" > "$out/auto.wat"
  for instruction in $instructions; do
    rg -q -F "$instruction" "$out/auto.wat"
  done
  if [ "$suite" = widened-coefficients ]; then
    for expect in pcmGains:i32x4.extmul_low_i16x8_s phaseScale:i64x2.extmul_high_i32x4_u \
      coordinateScale:i64x2.extmul_low_i32x4_s sequenceScale:i64x2.mul; do
      awk -v name="\"${expect%:*}\"" -v opcode="${expect#*:}" '
        $1 == "(export" && $2 == name { id = $4; sub(/\)\)$/, "", id) }
        /^  \(func / { active = $2 == "(;" id ";)" }
        active && $1 == opcode { found = 1 }
        END { exit !found }
      ' "$out/auto.wat"
    done
  fi
  if [ "$suite" = widened-paired-products ] && rg -q 'i32x4\.(mul|extmul_[a-z_]+_i16x8_s)' "$out/auto.wat"; then
    echo "$out still contains an unfused pair product" >&2
    exit 1
  fi
  if [ "$arch" = arm64 ] && [ "$suite" != widened-coefficients ]; then
    (
      unset AS_SIMD_WIDENED_ARITHMETIC AS_SIMD_WEIGHTED_AVERAGE
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc "$source" --config none -O3 --enable simd --exportRuntime \
        --use HAND=0 --transform ./transform -o "$out/default.wasm"
    )
    cmp "$out/default.wasm" "$out/auto.wasm"
  fi
done
