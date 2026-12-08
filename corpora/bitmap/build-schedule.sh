#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
dir=build/bitmap-schedule
mkdir -p "$dir"
asc=node_modules/.bin/asc
compile() {
  "$asc" "$@" --config none --enable simd -O3 --exportRuntime
}
printf 'export { raidParity } from "../../corpora/bitmap/index";\n' > "$dir/plain.ts"
compile "$dir/plain.ts" -o "$dir/plain.wasm"
compile corpora/bitmap/schedule.ts -o "$dir/cursor.wasm"
mode=1
for profile in group mixed words; do
  sed "s/const SCHEDULE: i32 = 0/const SCHEDULE: i32 = $mode/" corpora/bitmap/schedule.ts > "$dir/$profile.ts"
  compile "$dir/$profile.ts" -o "$dir/$profile.wasm"
  mode=$((mode + 1))
done
for hint in wago v8 jsc; do
  mkdir -p "$dir/$hint"
  (
    export AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$hint" AS_SIMD_GROUPED_STORES=0
    compile "$dir/plain.ts" --transform ./transform -o "$dir/$hint/control.wasm"
    AS_SIMD_MULTI_STREAM_FACTOR=8 compile "$dir/plain.ts" --transform ./transform -o "$dir/$hint/wide.wasm"
    AS_SIMD_RELATIVE_POINTERS=1 AS_SIMD_MULTI_STREAM_FACTOR=8 \
      compile "$dir/plain.ts" --transform ./transform -o "$dir/$hint/relative.wasm"
  )
  for profile in plain cursor group mixed words; do cp "$dir/$profile.wasm" "$dir/$hint/"; done
done
node corpora/stream-order/traps.mjs "$dir/plain.wasm" \
  "$dir/cursor.wasm" "$dir/group.wasm" "$dir/mixed.wasm" "$dir/words.wasm"
