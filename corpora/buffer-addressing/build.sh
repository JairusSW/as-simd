#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
out=build/buffer-addressing
suite=${2:-addressing}
if [ "$suite" = pairs ]; then out=build/buffer-addressing-pairs; fi
unset AS_SIMD_GROUPED_STORES
mkdir -p "$out"
compile() {
  node_modules/.bin/asc "$@" --config none --enable simd -O3 --exportRuntime
}
compile corpora/buffer-addressing/index.ts -o "$out/plain.wasm"
if [ "$suite" = pairs ]; then
  compile corpora/buffer-addressing/hand.ts --use BUFFER_SCHEDULE=4 -o "$out/hand-pair.wasm"
  compile corpora/buffer-addressing/hand.ts --use BUFFER_SCHEDULE=5 -o "$out/hand-reverse.wasm"
  for engine in v8 jsc wago; do
    dir="$out/$arch/$engine"
    mkdir -p "$dir"
    cp "$out/plain.wasm" "$out/hand-pair.wasm" "$out/hand-reverse.wasm" "$dir/"
    (
      export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
      AS_SIMD_END_PAIRS=0 compile corpora/buffer-addressing/index.ts --transform ./transform -o "$dir/control.wasm"
      for profile in pairs4 pairs4r end4p end4pr end8p end8pr; do
        AS_SIMD_GROUPED_STORES="$profile" compile corpora/buffer-addressing/index.ts --transform ./transform \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        test "$(grep -c 'loop \$[^ ]*-as-simd-grouped-stores$' "$dir/$profile.wat")" -eq 5
      done
    )
    node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/hand-pair.wasm" \
      "$dir/hand-reverse.wasm" "$dir/control.wasm" "$dir"/pairs4*.wasm "$dir"/end[48]p*.wasm
  done
  exit
fi
test "$suite" = addressing
mode=0
for profile in cursor index end aligned; do
  compile corpora/buffer-addressing/hand.ts --use BUFFER_SCHEDULE="$mode" \
    -t "$out/$profile.wat" -o "$out/$profile.wasm"
  mode=$((mode + 1))
done
for engine in v8 jsc wago; do
  mkdir -p "$out/$arch/$engine"
  (
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_END_INDEX=0
    compile corpora/buffer-addressing/index.ts --transform ./transform \
      -o "$out/$arch/$engine/control.wasm"
    for width in 4 8; do
      export AS_SIMD_GROUPED_STORES="end$width"
      compile corpora/buffer-addressing/index.ts --transform ./transform \
        -o "$out/$arch/$engine/auto$width.wasm" -t "$out/$arch/$engine/auto$width.wat"
      test "$(grep -c 'loop \$[^ ]*-as-simd-grouped-stores$' "$out/$arch/$engine/auto$width.wat")" -eq 5
    done
  )
done
node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/cursor.wasm" \
  "$out/index.wasm" "$out/end.wasm" "$out/aligned.wasm" "$out/$arch"/*/auto*.wasm
compile corpora/bitmap/check-grouped.ts -o "$out/live-plain.wasm"
AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=wago AS_SIMD_GROUPED_STORES=end4 \
  compile corpora/bitmap/check-grouped.ts --transform ./transform \
  -o "$out/$arch/live-auto.wasm" -t "$out/$arch/live-auto.wat"
test "$(grep -c 'loop \$[^ ]*-as-simd-grouped-stores$' "$out/$arch/live-auto.wat")" -eq 1
node corpora/stream-order/traps.mjs --large-groups "$out/live-plain.wasm" "$out/$arch/live-auto.wasm"
