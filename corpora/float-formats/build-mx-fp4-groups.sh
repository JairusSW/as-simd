#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
arch=${AS_SIMD_TARGET:-$(node -p 'process.arch')}
asc=node_modules/.bin/asc
build() {
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$1" AS_SIMD_MX_FP4_GROUP="$2" AS_SIMD_MX_FP4_PIPELINE="${6:-0}" \
    "$asc" "corpora/float-formats/$4.ts" --config none "$3" simd \
    --transform ./transform --exportRuntime -O3 -o "$5"
}
pipelines=
case "${1:-}" in
  pipeline) pipelines="simd-1 simd-2 swar-1" ;;
  pipeline-zip) pipelines=simd-3 ;;
esac
if [ -n "$pipelines" ]; then
  for variant in $pipelines; do
    feature=--enable
    validation=all,-relaxed-simd
    if [ "$variant" = swar-1 ]; then
      feature=--disable
      validation=all,-simd,-relaxed-simd
    fi
    for engine in v8 jsc wago; do
      dir="$out/fp4-pairs-mx-scale-pipeline-$variant/$engine"
      mkdir -p "$dir"
      build "$engine" 4 "$feature" bench-fp4-dot "$dir/prior.wasm"
      build "$engine" 4 "$feature" bench-fp4-dot "$dir/packed.wasm" "${variant##*-}"
      wasm-tools validate --features "$validation" "$dir/packed.wasm"
      if cmp -s "$dir/prior.wasm" "$dir/packed.wasm"; then
        echo "Expected the MXFP4 pipeline to change $variant on $engine" >&2
        exit 1
      fi
      for width in 2 4; do
        build "$engine" "$width" "$feature" index "$dir/check-$width.wasm" "${variant##*-}"
        wasm-tools validate --features "$validation" "$dir/check-$width.wasm"
      done
      node corpora/float-formats/check-mx.mjs "$dir/check-2.wasm" "$dir/check-4.wasm"
    done
  done
  for size in 65536 1048576; do
    node corpora/float-formats/input.mjs "$out/fp4-pairs-input-$size.bin" fp4-pairs "$size"
  done
  exit
fi
if [ "${1:-}" = verify-pipeline-default ]; then
  for variant in simd-2 swar-1; do
    feature=--enable
    if [ "$variant" = swar-1 ]; then feature=--disable; fi
    for engine in v8 jsc wago; do
      dir="$out/fp4-pairs-mx-scale-pipeline-$variant/$engine"
      env -u AS_SIMD_MX_FP4_GROUP -u AS_SIMD_MX_FP4_PIPELINE AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" corpora/float-formats/bench-fp4-dot.ts --config none "$feature" simd \
        --transform ./transform --exportRuntime -O3 -o "$dir/default.wasm"
      if [ "$variant/$engine" = simd-2/v8 ] && [ "$arch" = arm64 ]; then
        cmp "$dir/default.wasm" "$dir/packed.wasm"
      else
        env -u AS_SIMD_MX_FP4_GROUP AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MX_FP4_PIPELINE=0 \
          "$asc" corpora/float-formats/bench-fp4-dot.ts --config none "$feature" simd \
          --transform ./transform --exportRuntime -O3 -o "$dir/default-control.wasm"
        cmp "$dir/default.wasm" "$dir/default-control.wasm"
      fi
    done
  done
  exit
fi
for backend in simd swar; do
  feature=--enable
  validation=all,-relaxed-simd
  if [ "$backend" = swar ]; then
    feature=--disable
    validation=all,-simd,-relaxed-simd
  fi
  if [ "${1:-}" = verify-default ]; then
    for engine in v8 jsc wago; do
      root="$out/fp4-pairs-mx-scale-group-$backend"
      expected="$root-4/$engine/prior.wasm"
      if [ "$engine" = v8 ] || { [ "$engine" = wago ] && [ "$backend" = simd ]; }; then
        expected="$root-4/$engine/packed.wasm"
      fi
      env -u AS_SIMD_MX_FP4_GROUP AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MX_FP4_PIPELINE=0 \
        "$asc" corpora/float-formats/bench-fp4-dot.ts --config none "$feature" simd \
        --transform ./transform --exportRuntime -O3 -o "$root-4/$engine/default.wasm"
      cmp "$expected" "$root-4/$engine/default.wasm"
    done
    continue
  fi
  for engine in v8 jsc wago; do
    root="$out/fp4-pairs-mx-scale-group-$backend"
    mkdir -p "$root-2/$engine" "$root-4/$engine"
    build "$engine" 0 "$feature" bench-fp4-dot "$root-2/$engine/prior.wasm"
    cp "$root-2/$engine/prior.wasm" "$root-4/$engine/prior.wasm"
    for width in 2 4; do
      dir="$root-$width/$engine"
      build "$engine" "$width" "$feature" bench-fp4-dot "$dir/packed.wasm"
      wasm-tools validate --features "$validation" "$dir/packed.wasm"
      if cmp -s "$dir/prior.wasm" "$dir/packed.wasm"; then
        echo "Expected grouped MXFP4 scales to change the $backend module for $engine" >&2
        exit 1
      fi
      if [ "$engine" = jsc ] || [ "$engine" = wago ]; then
        build "$engine" "$width" "$feature" index "$dir/check.wasm"
        node corpora/float-formats/check-mx.mjs "$dir/check.wasm"
      fi
    done
  done
done
if [ "${1:-}" = verify-default ]; then exit; fi
for size in 65536 1048576; do
  node corpora/float-formats/input.mjs "$out/fp4-pairs-input-$size.bin" fp4-pairs "$size"
done
