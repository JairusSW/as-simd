#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=${AS_SIMD_FANOUT_MODULES:-build/map-forward}
asc=node_modules/.bin/asc
src=corpora/map-fanout/forward.ts
mkdir -p "$out"
for mode in 0 1 grouped; do
  AS_SIMD_MAP_FORWARD="$mode" "$asc" corpora/map-fanout/forward-live.ts --config none --enable simd -O3 \
    --use LIVE_FINAL_INPUT=0 --transform ./transform -o "$out/live-$mode.wasm" --textFile "$out/live-$mode.wat"
done
for mode in 1 grouped; do
  rg -q 'as-simd-outputs-group' "$out/live-$mode.wat"
done
node corpora/map-fanout/check.mjs "$out/live-0.wasm" "$out/live-1.wasm" "$out/live-grouped.wasm"
if [ "${AS_SIMD_FORWARD_ALIASES:-0}" = 1 ]; then
  for mode in 0 1; do
    AS_SIMD_MAP_FORWARD=grouped AS_SIMD_MAP_FORWARD_ALIASES="$mode" "$asc" corpora/map-fanout/forward-live.ts \
      --config none --enable simd -O3 --use LIVE_FINAL_INPUT=1 --transform ./transform \
      -o "$out/live-alias-$mode.wasm" --textFile "$out/live-alias-$mode.wat"
  done
  rg -q 'as-simd-outputs-group' "$out/live-alias-1.wat"
  node corpora/map-fanout/check.mjs "$out/live-alias-0.wasm" "$out/live-alias-1.wasm"
fi
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for variant in plain hand4 control default; do
    hand=0
    forward=0
    aliases=0
    set -- --transform ./transform
    case "$variant" in
      plain) set -- ;;
      hand4) hand=${AS_SIMD_FORWARD_HAND:-1}; set -- ;;
      default) forward=${AS_SIMD_FORWARD_LAYOUT:-1}; aliases=${AS_SIMD_FORWARD_ALIASES:-0} ;;
    esac
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_MAP_FORWARD="$forward" AS_SIMD_MAP_FORWARD_ALIASES="$aliases" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use "HAND=$hand" "$@" \
      --use "HAND_INPUT_ALIAS=${AS_SIMD_FORWARD_ALIASES:-0}" -o "$dir/$variant.wasm" --textFile "$dir/$variant.wat"
  done
  if ! awk '
    /^ \(func / { audio = $2 ~ /\/mixAndResidual$/ }
    /loop .*as-simd-outputs-group$/ { active = 1; loads = 0; stores = 0 }
    active && /v128.load/ { loads++ }
    active && /v128.store/ { stores++ }
    /br_if .*as-simd-outputs-group$/ {
      if (loads != (audio ? 8 : 4) || stores != 8) bad = 1
      active = 0
      groups++
    }
    END { exit bad || groups != 3 }
  ' "$dir/default.wat"; then
    echo "Expected three forwarded loops with both stores and no intermediate reloads for $target" >&2
    exit 1
  fi
  if rg -q 'as-simd-outputs-group' "$dir/control.wat"; then
    echo "The control must keep the two output passes" >&2
    exit 1
  fi
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir/hand4.wasm" "$dir/control.wasm" "$dir/default.wasm"
done
