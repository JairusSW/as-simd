#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
for profile in compact direct; do
  staged="$out/fp4-pairs-$profile/staged"
  modules="$out/fp4-pairs-$profile"
  mkdir -p "$staged/assembly/float" "$staged/corpora/float-formats"
  cp assembly/float/*.ts "$staged/assembly/float/"
  cp corpora/float-formats/bench.ts corpora/float-formats/bench-mx.ts \
    corpora/float-formats/bench-fp4-dot.ts "$staged/corpora/float-formats/"
  sed 's|"as-simd/assembly/float"|"../../assembly/float/index"|g; s|"as-simd"|"../../assembly/float/index"|g' \
    corpora/float-formats/index.ts > "$staged/corpora/float-formats/index.ts"
  node corpora/float-formats/fp4-pair-table.mjs "$staged" "$profile"
  node_modules/.bin/asc "$staged/corpora/float-formats/bench-fp4-dot.ts" --config none --disable simd \
    -O3 --exportRuntime -o "$modules/packed.wasm"
  node_modules/.bin/asc "$staged/corpora/float-formats/index.ts" --config none --disable simd \
    -O3 --exportRuntime -o "$modules/check.wasm"
  node_modules/.bin/asc corpora/float-formats/bench-fp4-dot.ts --config none --disable simd \
    -O3 --exportRuntime -o "$modules/prior.wasm"
  for build in prior packed check; do
    wasm-tools validate --features all,-simd,-relaxed-simd "$modules/$build.wasm"
  done
done
for schedule in 1 2; do
  modules="$out/fp4-batch-$schedule"
  mkdir -p "$modules"
  node_modules/.bin/asc corpora/float-formats/bench-fp4-dot.ts --config none --enable simd \
    -O3 --exportRuntime -o "$modules/prior.wasm"
  node_modules/.bin/asc corpora/float-formats/bench-fp4-dot.ts --config none --enable simd \
    -O3 --exportRuntime --use "AS_SIMD_FP4_BATCH=$schedule" -o "$modules/packed.wasm"
  node_modules/.bin/asc corpora/float-formats/index.ts --config none --enable simd \
    -O3 --exportRuntime --use "AS_SIMD_FP4_BATCH=$schedule" -o "$modules/check.wasm"
  for build in prior packed check; do
    wasm-tools validate --features all,-relaxed-simd "$modules/$build.wasm"
  done
  if cmp -s "$modules/prior.wasm" "$modules/packed.wasm"; then
    echo "Expected the FP4 accumulation schedule to change the Wasm" >&2
    exit 1
  fi
done
for engine in v8 jsc wago; do
  for profile in fp4-pairs-auto fp4-batch-auto; do
    modules="$out/$profile/$engine"
    mkdir -p "$modules"
    feature=--disable
    if [ "$profile" = fp4-batch-auto ]; then feature=--enable; fi
    for mode in prior packed; do
      table=0
      batch=0
      if [ "$mode" = packed ]; then
        if [ "$profile" = fp4-pairs-auto ]; then table=compact; else batch=default; fi
      fi
      AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_FP4_TABLE="$table" AS_SIMD_FP4_BATCH="$batch" \
        node_modules/.bin/asc corpora/float-formats/bench-fp4-dot.ts --config none "$feature" simd \
        --transform ./transform -O3 --exportRuntime -o "$modules/$mode.wasm"
    done
    if [ "$profile" = fp4-batch-auto ] && [ "$engine" = v8 ]; then
      cmp "$modules/prior.wasm" "$modules/packed.wasm"
    elif cmp -s "$modules/prior.wasm" "$modules/packed.wasm"; then
      echo "Expected the automatic FP4 schedule to change $profile on $engine" >&2
      exit 1
    fi
  done
done
verify="$out/fp4-auto-check"
mkdir -p "$verify"
for mode in compact direct batch; do
  feature=--disable
  validation=all,-simd,-relaxed-simd
  if [ "$mode" = batch ]; then
    feature=--enable
    validation=all,-relaxed-simd
  fi
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=jsc AS_SIMD_FP4_TABLE="$mode" \
    node_modules/.bin/asc corpora/float-formats/index.ts --config none "$feature" simd --transform ./transform \
    -O3 --exportRuntime -o "$verify/$mode.wasm"
  wasm-tools validate --features "$validation" "$verify/$mode.wasm"
done
set -- "$out/fp4-pairs-compact/check.wasm" "$out/fp4-pairs-direct/check.wasm" \
  "$out/fp4-batch-1/check.wasm" "$out/fp4-batch-2/check.wasm" \
  "$verify/compact.wasm" "$verify/direct.wasm" "$verify/batch.wasm"
node corpora/float-formats/check.mjs "$@"
node corpora/float-formats/check-mx.mjs "$@"
node corpora/float-formats/check-fp4-pairs.mjs "$@"
for size in 65536 1048576; do
  node corpora/float-formats/input.mjs "$out/fp4-pairs-input-$size.bin" fp4-pairs "$size"
done
