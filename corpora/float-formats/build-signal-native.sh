#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
engine=${2:?engine profile}
out="build/float-formats/signal-native/$arch/$engine"
mkdir -p "$out"
for profile in plain hand default selected loads4 floatStages2 floatStages4 floatStages8; do
  source=corpora/float-formats/signal.ts
  unset AS_SIMD_GROUPED_STORES
  unset AS_SIMD_FLOAT_STAGES
  set -- --transform ./transform
  case "$profile" in
    plain) set -- ;;
    hand) set --; source=corpora/float-formats/signal-native-hand.ts ;;
    default) export AS_SIMD_FLOAT_STAGES=0 ;;
    selected) ;;
    *) export AS_SIMD_GROUPED_STORES="$profile" ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FLOAT_ROUNDING=0 AS_SIMD_FLOAT_EDGE_STAGES=0 \
    node_modules/.bin/asc "$source" --config none --enable simd -O3 --exportRuntime \
    "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  wasm-tools validate --features all,-relaxed-simd "$out/$profile.wasm"
done
case "$arch/$engine" in
  arm64/jsc) expected=floatStages4 ;;
  arm64/wago) expected=floatStages2 ;;
  *) expected=default ;;
esac
for profile in selected "$expected"; do
  awk '
    /^ \(func \$.*\/quantizeEnvelope32 / { active=1 }
    active { print }
    /^ \)/ { active=0 }
  ' "$out/$profile.wat" > "$out/$profile-quantize.wat"
done
cmp "$out/selected-quantize.wat" "$out/$expected-quantize.wat"
for profile in floatStages2 floatStages4 floatStages8; do
  # Check both that grouping fired and that its loop contains the selected width.
  awk -v width="${profile#floatStages}" '
    /^ \(func \$.*\/quantizeEnvelope32 / { active=1 }
    active && /loop .*as-simd-grouped-stores$/ { grouped=1 }
    grouped && /f32x4.sqrt/ { roots++ }
    grouped && /br_if .*as-simd-grouped-stores$/ { complete=1; exit }
    /^ \)/ { active=0 }
    END { exit (!complete || roots != width) }
  ' "$out/$profile.wat"
done
node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/hand.wasm" "$out/default.wasm" \
  "$out/selected.wasm" "$out/loads4.wasm" "$out/floatStages2.wasm" "$out/floatStages4.wasm" "$out/floatStages8.wasm"
node corpora/float-formats/input.mjs "$out/input.bin" signal
