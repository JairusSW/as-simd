#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
dir="build/word-lane-algebra/$arch"
asc=node_modules/.bin/asc
mkdir -p "$dir"
suite=${2:-}
if [ "$suite" = signed-bias ] || [ "$suite" = clamp-levels ] || [ "$suite" = counters ]; then
  source="corpora/word-lane-algebra/$suite.ts"
  if [ "$suite" = signed-bias ]; then
    directory=signed-uniform-saturation
    option=AS_SIMD_WORD_UNIFORM_SATURATION
  elif [ "$suite" = clamp-levels ]; then
    directory=uniform-clamp-levels
    option=AS_SIMD_WORD_UNIFORM_CLAMP
  else
    directory=word-predicate-counters
    option=AS_SIMD_WORD_PREDICATE_COUNTERS
  fi
  for engine in v8 jsc wago; do
    out="build/$directory/$arch/$engine"
    mkdir -p "$out"
    "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$out/plain.wasm"
    for enabled in 0 1; do
      profile=control
      if [ "$enabled" = 1 ]; then profile=auto; fi
      set -- "$option=$enabled"
      if [ "$suite" != counters ]; then
        set -- "$@" AS_SIMD_WORD_SIGNED_SATURATION=1 AS_SIMD_WORD_UNIFORM_EXTREMA=1
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" env "$@" "$asc" "$source" --config none --disable simd \
        --exportRuntime -O3 --transform ./transform -o "$out/$profile.wasm" -t "$out/$profile.wat"
    done
    if cmp -s "$out/control.wasm" "$out/auto.wasm"; then
      echo "Expected $suite to change the code for $arch/$engine" >&2
      exit 1
    fi
    case "$suite-$arch-$engine" in
      counters-*)
        env -u AS_SIMD_WORD_PREDICATE_COUNTERS AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" "$source" --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$out/default.wasm"
        reference=control
        if [ "$arch" = arm64 ]; then reference=auto; fi
        cmp "$out/default.wasm" "$out/$reference.wasm" ;;
      signed-bias-arm64-v8|signed-bias-arm64-wago|signed-bias-arm64-jsc)
        (
          unset AS_SIMD_WORD_UNIFORM_SATURATION AS_SIMD_WORD_SIGNED_SATURATION
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "$source" --config none --disable simd \
            --exportRuntime -O3 --transform ./transform -o "$out/default.wasm" -t "$out/default.wat"
        )
        if [ "$engine" = jsc ]; then
          (
            unset AS_SIMD_WORD_SIGNED_SATURATION
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_UNIFORM_SATURATION=0 \
              "$asc" "$source" --config none --disable simd --exportRuntime -O3 --transform ./transform \
              -o "$out/prior-default.wasm" -t "$out/prior-default.wat"
          )
          node corpora/word-lane-algebra/check-bias-profiles.mjs "$out"
        else
          cmp "$out/default.wasm" "$out/auto.wasm"
        fi
        node corpora/stream-order/traps.mjs "$out/plain.wasm" "$out/default.wasm" ;;
      clamp-levels-arm64-v8|clamp-levels-arm64-jsc)
        (
          unset AS_SIMD_WORD_UNIFORM_CLAMP AS_SIMD_WORD_UNIFORM_EXTREMA
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "$source" --config none --disable simd \
            --exportRuntime -O3 --transform ./transform -o "$out/default.wasm"
        )
        cmp "$out/default.wasm" "$out/auto.wasm" ;;
    esac
    node corpora/stream-order/traps.mjs "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm"
  done
  exit
fi
for profile in plain hand; do
  source=corpora/applications/index.ts
  if [ "$profile" = hand ]; then source=corpora/handwritten/index.ts; fi
  "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$dir/$profile.wasm"
done
"$asc" corpora/word-lane-algebra/edges.ts --config none --runtime stub --exportRuntime \
  --enable simd -O3 -o "$dir/edge-plain.wasm"
for profile in control core compare all; do
  mode=$profile
  case "$mode" in control) mode=0;; all) mode=1;; esac
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_LANE_ALGEBRA="$mode" "$asc" corpora/applications/index.ts \
    --config none --disable simd --exportRuntime -O3 --transform ./transform \
    -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_LANE_ALGEBRA="$mode" "$asc" corpora/word-lane-algebra/edges.ts \
    --config none --runtime stub --exportRuntime --disable simd -O3 --transform ./transform \
    -o "$dir/edge-$profile.wasm" -t "$dir/edge-$profile.wat"
done
AS_SIMD_TARGET="$arch" AS_SIMD_WORD_UNIFORM_EXTREMA=1 "$asc" corpora/word-lane-algebra/edges.ts \
  --config none --runtime stub --exportRuntime --disable simd -O3 --transform ./transform \
  -o "$dir/edge-uniform-extrema.wasm"
if cmp -s "$dir/edge-all.wasm" "$dir/edge-uniform-extrema.wasm"; then
  echo "Expected uniform extrema to change the packed lane code" >&2
  exit 1
fi
AS_SIMD_TARGET="$arch" AS_SIMD_WORD_UNIFORM_SATURATION=1 "$asc" corpora/word-lane-algebra/edges.ts \
  --config none --runtime stub --exportRuntime --disable simd -O3 --transform ./transform \
  -o "$dir/edge-uniform-saturation.wasm"
if cmp -s "$dir/edge-all.wasm" "$dir/edge-uniform-saturation.wasm"; then
  echo "Expected uniform saturation to change the packed lane code" >&2
  exit 1
fi
AS_SIMD_TARGET="$arch" AS_SIMD_WORD_UNIFORM_CLAMP=1 "$asc" corpora/word-lane-algebra/edges.ts \
  --config none --runtime stub --exportRuntime --disable simd -O3 --transform ./transform \
  -o "$dir/edge-uniform-clamp.wasm"
if cmp -s "$dir/edge-all.wasm" "$dir/edge-uniform-clamp.wasm"; then
  echo "Expected fused clamps to change the packed lane code" >&2
  exit 1
fi
(
  unset AS_SIMD_WORD_LANE_ALGEBRA
  AS_SIMD_TARGET="$arch" "$asc" corpora/applications/index.ts --config none \
    --disable simd --exportRuntime -O3 --transform ./transform -o "$dir/default.wasm"
)
cmp "$dir/default.wasm" "$dir/all.wasm"
node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/core.wasm" "$dir/compare.wasm" "$dir/all.wasm"
node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/all.wasm"
node corpora/word-lane-algebra/check.mjs "$dir"/edge-*.wasm
