#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
engine=${2:?engine profile}
out="build/float-formats/signal-rounding/$arch/$engine"
mkdir -p "$out"
for profile in plain hand prior default edges2 edges4 edges8 selected; do
  source=corpora/float-formats/signal.ts
  unset AS_SIMD_FLOAT_ROUNDING
  unset AS_SIMD_GROUPED_STORES
  export AS_SIMD_FLOAT_EDGE_STAGES=0
  set -- --transform ./transform
  case "$profile" in
    plain) set -- ;;
    hand) source=corpora/float-formats/signal-rounding-hand.ts; set -- ;;
    prior) export AS_SIMD_FLOAT_ROUNDING=0 ;;
    edges[248]) export AS_SIMD_GROUPED_STORES="floatEdges${profile#edges}" ;;
    selected) unset AS_SIMD_FLOAT_EDGE_STAGES ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "$source" \
    --config none --enable simd -O3 --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  wasm-tools validate --features all,-relaxed-simd "$out/$profile.wasm"
  awk '/^ \(func \$.*\/gridOverlap64 / { active=1 } active { print } /^ \)/ { active=0 }' \
    "$out/$profile.wat" > "$out/$profile-grid.wat"
done
expected=default
if [ "$arch/$engine" = arm64/wago ]; then expected=edges2; fi
cmp "$out/selected-grid.wat" "$out/$expected-grid.wat"
rg -q 'f64x2.trunc' "$out/prior-grid.wat"
! rg -q 'f64x2.trunc' "$out/default-grid.wat"
for profile in edges2 edges4 edges8; do
  width=${profile#edges}
  awk -v width="$width" '
    /loop .*as-simd-grouped-stores$/ { grouped=1 }
    grouped && /f64x2.ceil/ { ceils++ }
    grouped && /f64x2.floor/ { floors++ }
    grouped && /br_if .*as-simd-grouped-stores$/ { complete=1; exit }
    END { exit (!complete || ceils != width || floors != width) }
  ' "$out/$profile-grid.wat"
done
node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/hand.wasm" "$out/prior.wasm" \
  "$out/default.wasm" "$out/edges2.wasm" "$out/edges4.wasm" "$out/edges8.wasm" "$out/selected.wasm"
node corpora/float-formats/input.mjs "$out/input.bin" signal
