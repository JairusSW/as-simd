#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
dir=build/bitmap-grouped
asc=node_modules/.bin/asc
mkdir -p "$dir/wago"
compile() {
  "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime "$@"
}
compile -o "$dir/wago/plain.wasm"
"$asc" corpora/handwritten/index.ts --config none --enable simd -O3 --exportRuntime -o "$dir/wago/hand.wasm"
for hint in node bun wago; do
  engine=$hint
  case "$hint" in node) engine=v8;; bun) engine=jsc;; esac
  mkdir -p "$dir/$hint"
  (
    export AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine"
    AS_SIMD_GROUPED_STORES=0 compile --transform ./transform -o "$dir/$hint/control.wasm"
    AS_SIMD_GROUPED_STORES=bitwise compile --transform ./transform -o "$dir/$hint/auto.wasm"
    unset AS_SIMD_GROUPED_STORES
    compile --transform ./transform -o "$dir/$hint/default.wasm"
    measured=auto
    if [ "$hint" = wago ]; then measured=control; fi
    cmp "$dir/$hint/default.wasm" "$dir/$hint/$measured.wasm"
  )
done
node corpora/check.mjs "$dir/wago/plain.wasm" "$dir"/node/*.wasm "$dir"/bun/*.wasm "$dir"/wago/auto.wasm "$dir"/wago/control.wasm
node corpora/stream-order/traps.mjs "$dir/wago/plain.wasm" "$dir"/node/*.wasm "$dir"/bun/*.wasm "$dir"/wago/auto.wasm "$dir"/wago/control.wasm
"$asc" corpora/bitmap/check-grouped.ts --config none --enable simd -O3 -o "$dir/check-plain.wasm"
AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=v8 AS_SIMD_GROUPED_STORES=bitwise \
  "$asc" corpora/bitmap/check-grouped.ts --config none --enable simd -O3 \
    --transform ./transform -o "$dir/check-auto.wasm"
node corpora/stream-order/traps.mjs "$dir/check-plain.wasm" "$dir/check-auto.wasm"
