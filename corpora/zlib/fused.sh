#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/zlib
src="$out/fused-source"
mkdir -p "$src"
cp corpora/zlib/fused.ts corpora/zlib/app.ts "$src/"
# Substitute the fused block only in the handwritten experiment. Keep the
# original copy and checksum as the overlap and out-of-bounds fallback.
awk '
  BEGIN { print "import { tryCopyAndChecksum } from \"./fused\";" }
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
' corpora/zlib/encode.ts > "$src/encode.ts"
for entry in app encode; do
  node_modules/.bin/asc "$src/$entry.ts" --config none --enable simd -O3 --use HAND=1 -o "$out/$entry-fused.wasm"
done
node corpora/zlib/check-fused.mjs

for entry in app encode; do
  AS_SIMD_BYTE_INDEX_BULK=1 AS_SIMD_WEIGHTED_BYTES=1 node_modules/.bin/asc "corpora/zlib/$entry.ts" --config none --enable simd -O3 --transform ./transform --use HAND=0 -o "$out/$entry-bulk.wasm" -t "$out/$entry-bulk.wat"
done
grep -q 'memory.copy' "$out/encode-bulk.wat"
node corpora/zlib/check-fused.mjs bulk
