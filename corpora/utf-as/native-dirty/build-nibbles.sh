#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."

arch=${1:?pass x64 or arm64}
payloads=${2:-../json-as/assembly/__benches__/payloads}
reference=${3:-}
out=build/utf-nibble-sharing
src="$out/source"
mkdir -p "$src"
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -x -C "$src"
cp corpora/utf-as/validator/public-entry.ts "$src/entry.ts"
cp corpora/utf-as/native-dirty/masks-entry.ts "$src/masks-entry.ts"
asc=node_modules/.bin/asc
unset AS_SIMD_UTF8_DIRTY_BLOCKS
"$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 -o "$out/$arch-plain.wasm"
"$asc" "$src/masks-entry.ts" --config none --enable simd -O3 -o "$out/$arch-masks-plain.wasm"

set -- "$out/$arch-masks-plain.wasm"
for mode in shared-nibbles shared-lookup; do
  AS_SIMD_TARGET="$arch" AS_SIMD_UTF8_DIRTY_BLOCKS="$mode" \
    "$asc" "$src/masks-entry.ts" --config none --enable simd -O3 --transform ./transform \
    -o "$out/$arch-masks-$mode.wasm"
  set -- "$@" "$out/$arch-masks-$mode.wasm"
done
node corpora/utf-as/native-dirty/check.mjs "$@"

for engine in v8 jsc wago; do
  set -- "$arch-plain"
  for profile in current shared-nibbles shared-lookup; do
    stem="$arch-$engine-$profile"
    (
      if [ "$profile" != current ]; then export AS_SIMD_UTF8_DIRTY_BLOCKS="$profile"; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform \
        -o "$out/$stem.wasm" -t "$out/$stem.wat"
    )
    if [ "$profile" != current ] && cmp -s "$out/$stem.wasm" "$out/$arch-$engine-current.wasm"; then
      echo "Expected a distinct $stem build" >&2
      exit 1
    fi
    set -- "$@" "$stem"
  done
  if [ -n "$reference" ]; then
    for mode in nibbles lookup; do
      stem="$arch-$engine-handwritten-$mode"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF8_DIRTY_BLOCKS="shared-$mode" \
        "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform "$reference" \
        -o "$out/$stem.wasm"
      set -- "$@" "$stem"
    done
  fi
  AS_SIMD_UTF8_MANAGED_INPUT=1 node corpora/utf-as/validator/run.mjs "$out" "$payloads" check "$@"
done
