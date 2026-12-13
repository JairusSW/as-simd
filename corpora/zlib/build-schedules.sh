#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
out="build/adler-groups/$arch"
src=build/adler-groups/hand-source
asc=node_modules/.bin/asc
mkdir -p "$out" "$src"
unset AS_SIMD_ENGINE
# Keep the original group-width experiment reproducible.
export AS_SIMD_ADLER_PAIR_WEIGHTS=0
export AS_SIMD_ADLER_GP_PAIR_WEIGHTS=0
cp corpora/zlib/app.ts corpora/zlib/fused.ts corpora/zlib/mixed-fused.ts "$src/"

# Keep the complete original encoder around the handwritten fused block.
(
  printf '%s\n' 'import { tryCopyAndChecksum } from "./fused";'
  awk '
  /^    let i: u32 = 0;$/ {
    ++matches
    print "    const pair = tryCopyAndChecksum(dst, input, size, a, b);"
    print "    if (pair >= 0) {"
    print "      a = u32(pair); b = u32(pair >> 32);"
    print "      dst += size; input += size; left -= size;"
    print "      continue;"
    print "    }"
  }
  { print }
  END { if (matches != 1) exit 1 }
' corpora/zlib/encode.ts
) > "$src/encode.ts"
for entry in app encode; do
  "$asc" "corpora/zlib/$entry.ts" --config none --enable simd --exportRuntime -O3 \
    --use HAND=0 -o "$out/$entry-plain.wasm"
  "$asc" "$src/$entry.ts" --config none --enable simd --exportRuntime -O3 \
    --use HAND=1 -o "$out/$entry-fused.wasm"
done
(
  printf '%s\n' 'import { copyAndUpdateMixed } from "./mixed-fused";'
  awk '{ sub(/const pair = copyAndUpdate\(/, "const pair = copyAndUpdateMixed("); print }' corpora/zlib/fused.ts
) > "$src/fused.ts"
for entry in app encode; do
  "$asc" "$src/$entry.ts" --config none --enable simd --exportRuntime -O3 \
    --use HAND=1 -o "$out/$entry-hand-mixed.wasm"
done
for variant in control vec2 vec4 mix2 mix4 gp2; do
  schedule=$variant
  if [ "$variant" = control ]; then schedule=0; fi
  for entry in app encode; do
    AS_SIMD_TARGET="$arch" AS_SIMD_ADLER_SCHEDULE="$schedule" "$asc" "corpora/zlib/$entry.ts" \
      --config none --enable simd --exportRuntime -O3 --use HAND=0 --transform ./transform \
      -o "$out/$entry-$variant.wasm" -t "$out/$entry-$variant.wat"
    if [ "$schedule" != 0 ]; then
      rg -q 'loop \$[^ ]*as-simd-adler-group$' "$out/$entry-$variant.wat"
    fi
  done
done
for variant in control vec2 vec4 mix2 mix4 gp2 fused hand-mixed; do
  node corpora/zlib/check-fused.mjs "$variant" plain "$out"
done
for engine in portable v8 jsc wago; do
  chosen=vec2
  case "$arch-$engine" in
    arm64-v8|arm64-jsc) chosen=mix4;;
    x64-wago) chosen=vec4;;
  esac
  (
    unset AS_SIMD_ADLER_SCHEDULE AS_SIMD_ENGINE AS_SIMD_TARGET
    if [ "$engine" != portable ]; then
      export AS_SIMD_TARGET=$arch AS_SIMD_ENGINE=$engine
    fi
    "$asc" corpora/zlib/app.ts --config none --enable simd --exportRuntime -O3 \
      --use HAND=0 --transform ./transform -o "$out/default-$engine.wasm"
  )
  cmp "$out/default-$engine.wasm" "$out/app-$chosen.wasm"
done
