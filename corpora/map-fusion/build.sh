#!/bin/sh
set -eu
profile=$1
suite=${2:-fusion}
target=${profile%-*}
engine=${profile#*-}
case "$suite" in
  fusion) source=index; modes="plain hand control auto";;
  chain) source=chains; modes="plain hand hand4 control prior auto";;
  clamp) source=chains; modes="plain hand4 control auto";;
  reduction|reduction4) source=reductions; modes="plain hand control auto";;
  *) exit 2;;
esac
dir="build/map-$suite/$profile"
asc=node_modules/.bin/asc
mkdir -p "$dir"
if [ "$suite" = chain ]; then
  prior="$dir/prior-transform"
  mkdir -p "$prior"
  git archive 50545724465e08c1a59f806867f41a6cb0099418 transform/lib transform/package.json | tar -xf - -C "$prior"
fi
for mode in $modes; do
  hand=0
  file="$source"
  unset AS_SIMD_MAP_FUSION
  unset AS_SIMD_FLOAT_CLAMP
  export AS_SIMD_MAP_REDUCTION=0
  if [ "$suite" = reduction ] && [ "$mode" = auto ]; then export AS_SIMD_MAP_REDUCTION=1; fi
  if [ "$suite" = reduction4 ]; then
    if [ "$mode" = control ]; then export AS_SIMD_MAP_REDUCTION=1; fi
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_REDUCTION=4; fi
  fi
  if [ "$suite" != clamp ] || [ "$mode" = control ]; then export AS_SIMD_FLOAT_CLAMP=0; fi
  set -- --transform ./transform
  case "$mode" in
    plain) set --;;
    hand) set --; hand=1;;
    hand4)
      set --
      if [ "$suite" = clamp ]; then file=clamp-hand; else hand=4; fi;;
    prior) set -- --transform "./$prior/transform";;
    control) if [ "$suite" = fusion ] || [ "$suite" = chain ]; then export AS_SIMD_MAP_FUSION=0; fi;;
  esac
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
    "$asc" "corpora/map-fusion/$file.ts" --config none --enable simd -O3 --use HANDWRITTEN="$hand" \
      --exportRuntime "$@" -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
done
if [ "$source" = reductions ]; then
  test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction$' "$dir/auto.wat")" -eq 3
  if [ "$suite" = reduction4 ]; then
    test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction-group4$' "$dir/auto.wat")" -eq 3
    if [ "$target" = arm64 ]; then
      (
        unset AS_SIMD_MAP_REDUCTION
        AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/reductions.ts \
          --config none --enable simd -O3 --use HANDWRITTEN=0 --exportRuntime --transform ./transform \
          -o "$dir/default.wasm"
      )
      cmp "$dir/default.wasm" "$dir/auto.wasm"
    fi
  fi
  if cmp -s "$dir/plain.wasm" "$dir/hand.wasm"; then
    echo "The handwritten reduction build must contain the four-vector loop." >&2
    exit 1
  fi
  node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
  "$asc" corpora/map-fusion/reduction-live.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/reduction-live.ts \
    --config none --enable simd -O3 --transform ./transform -t "$dir/live-auto.wat" -o "$dir/live-auto.wasm"
  test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction$' "$dir/live-auto.wat")" -eq 1
  node corpora/check.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  exit 0
fi
test "$(rg -c 'loop \$[^ ]+-as-simd-fused-map$' "$dir/auto.wat")" -eq 3
if [ "$suite" = clamp ]; then
  rg -q 'f32x4\.pmin' "$dir/auto.wat"
  node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand4.wasm" "$dir/auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand4.wasm" "$dir/auto.wasm"
  exit 0
fi
if [ "$suite" = chain ]; then
  node corpora/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/hand4.wasm" "$dir/control.wasm" "$dir/prior.wasm" "$dir/auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/hand4.wasm" "$dir/control.wasm" "$dir/prior.wasm" "$dir/auto.wasm"
  "$asc" corpora/map-fusion/chain-live.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/chain-live.ts \
    --config none --enable simd -O3 --transform ./transform -o "$dir/live-auto.wasm" -t "$dir/live-auto.wat"
  rg -q 'loop \$[^ ]+-as-simd-fused-map$' "$dir/live-auto.wat"
  node corpora/check.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  exit 0
fi
"$asc" corpora/map-fusion/hand4.ts --config none --enable simd -O3 --use HANDWRITTEN=0 \
  --exportRuntime -o "$dir/hand4.wasm"
for mode in control auto; do
  unset AS_SIMD_MAP_FUSION
  if [ "$mode" = control ]; then export AS_SIMD_MAP_FUSION=0; fi
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
    "$asc" corpora/map-fusion/live.ts --config none --enable simd -O3 --transform ./transform \
      -o "$dir/live-$mode.wasm" -t "$dir/live-$mode.wat"
done
rg -q 'loop \$[^ ]+-as-simd-fused-map$' "$dir/live-auto.wat"
node corpora/byte-windows/check-native.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/hand4.wasm" \
  "$dir/control.wasm" "$dir/auto.wasm"
node corpora/byte-windows/check-native.mjs "$dir/live-control.wasm" "$dir/live-auto.wasm"
