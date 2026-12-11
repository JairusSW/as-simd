#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
suite=${AS_SIMD_BITWISE_SUITE:-bitwise-sparse}
case "$suite" in
  bitwise-sparse) candidates="sparse4 sparse8"; label=as-simd-grouped-stores ;;
  bitwise-adaptive) candidates=adaptive; label=as-simd-sparse-adaptive ;;
  *) exit 2 ;;
esac
for arch in "$@"; do
  for engine in v8 jsc wago; do
    dir="build/$suite/$arch/$engine"
    mkdir -p "$dir"
    for variant in plain control $candidates; do
      set -- --transform ./transform
      adaptive=0
      case "$variant" in
        plain) set --; group= ;;
        control) group= ;;
        adaptive) group=; adaptive=1 ;;
        *) group=$variant ;;
      esac
      (
        export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SPARSE_UPDATES="$adaptive"
        if [ -n "$group" ]; then export AS_SIMD_GROUPED_STORES="$group"; else unset AS_SIMD_GROUPED_STORES; fi
        node_modules/.bin/asc corpora/bitmap/sparse.ts --config none --enable simd -O3 --exportRuntime \
          "$@" -o "$dir/$variant.wasm" --textFile "$dir/$variant.wat"
      )
    done
    for variant in $candidates; do
      width=${variant#sparse}
      if [ "$variant" = adaptive ]; then
        if [ "$engine" = wago ]; then width=8; else width=4; fi
      fi
      if ! awk -v width="$width" -v label="$label" '
        /loop / && $0 ~ (label "$") { active = 1; before = 0; stores = 0; tested = 0 }
        active && /v128.any_true/ { tested++ }
        active && !tested && /v128.store/ { before++ }
        active && /v128.store/ { stores++ }
        /br_if / && $0 ~ (label "$") {
          if (tested != 1 || before || stores != width) bad = 1
          active = 0
          groups++
        }
        END { exit bad || groups != 3 }
      ' "$dir/$variant.wat"; then
        echo "Expected each sparse group to test its delta before storing for $arch-$engine-$variant" >&2
        exit 1
      fi
    done
    set -- "$dir/plain.wasm" "$dir/control.wasm"
    for variant in $candidates; do set -- "$@" "$dir/$variant.wasm"; done
    node corpora/stream-order/traps.mjs --large-groups --sparse-inputs "$@"
  done
done
