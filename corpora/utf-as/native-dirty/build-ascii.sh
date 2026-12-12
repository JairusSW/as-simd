#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=${1:?pass x64 or arm64}
payloads=${2:-../json-as/assembly/__benches__/payloads}
out=build/utf-native-ascii
suite=${AS_SIMD_ASCII_SUITE:-ascii}
schedules="current:default offset4:offset4 adjacent2:adjacent2 adjacent4:adjacent4 adaptive4:adjacent4"
engines="v8 jsc wago"
case "$suite" in
  recovery)
    out=build/utf-ascii-recovery
    schedules="previous:default recover2:recover2 recover4:recover4 recheck4:recheck4 adaptive-recovery:recover4" ;;
  width)
    out=build/utf-ascii-width
    engines=wago
    schedules="previous:offset4 default:default offset8:offset8 offset16:offset16 boolean4:boolean4 boolean8:boolean8" ;;
  ascii) ;;
  *) echo "Unknown ASCII benchmark suite $suite" >&2; exit 2 ;;
esac
src=$out/source
mkdir -p "$src"
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -x -C "$src"
cp corpora/utf-as/validator/public-entry.ts "$src/entry.ts"
asc=node_modules/.bin/asc
"$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 -o "$out/$arch-plain.wasm"

for engine in $engines; do
  set -- "$arch-plain"
  for profile in $schedules; do
    mode=${profile%:*}
    schedule=${profile#*:}
    stem=$arch-$engine-$mode
    if [ "$schedule" = default ]; then
      (
        unset AS_SIMD_ASCII_RUNS AS_SIMD_ASCII_RETRY AS_SIMD_UTF8_DIRTY_BLOCKS
        if [ "$engine" = wago ]; then
          case "$mode" in
            current) export AS_SIMD_ASCII_RUNS=0 ;;
            previous) export AS_SIMD_ASCII_RUNS=offset4 ;;
          esac
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$out/$stem.wasm"
      )
    else
      retry=512
      case "$mode" in adaptive4|adaptive-recovery) retry=adaptive ;; esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ASCII_RUNS="$schedule" \
        AS_SIMD_ASCII_RETRY="$retry" AS_SIMD_UTF8_DIRTY_BLOCKS=0 \
        "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$out/$stem.wasm"
    fi
    set -- "$@" "$stem"
  done
  if [ "$suite" != ascii ]; then
    if [ "$suite" = width ]; then
      if [ "$arch" = arm64 ]; then expected=boolean4; else expected=previous; fi
      cmp "$out/$arch-$engine-$expected.wasm" "$out/$arch-$engine-default.wasm"
    fi
    AS_SIMD_UTF8_MANAGED_INPUT=1 node corpora/utf-as/validator/run.mjs "$out" "$payloads" check "$@"
    continue
  fi
  if cmp -s "$out/$arch-$engine-offset4.wasm" "$out/$arch-$engine-adjacent4.wasm"; then
    echo "Expected distinct ASCII entry schedules for $arch-$engine" >&2
    exit 1
  fi
  if [ "$engine" = wago ]; then
    (
      unset AS_SIMD_ASCII_RUNS AS_SIMD_ASCII_RETRY AS_SIMD_UTF8_DIRTY_BLOCKS
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform \
          -o "$out/$arch-$engine-default.wasm"
    )
    if [ "$arch" = x64 ]; then cmp "$out/$arch-$engine-offset4.wasm" "$out/$arch-$engine-default.wasm"; fi
    set -- "$@" "$arch-$engine-default"
  fi
  AS_SIMD_UTF8_MANAGED_INPUT=1 node corpora/utf-as/validator/run.mjs "$out" "$payloads" check "$@"
done
