#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

out=build/text-words
src=corpora/text-statistics/words.ts
asc=node_modules/.bin/asc
mkdir -p "$out"
node corpora/text-statistics/check-predicates.mjs
node corpora/text-statistics/check-shared-words.mjs
"$asc" "$src" --config none --enable simd -O3 --exportRuntime -o "$out/plain.wasm"
"$asc" corpora/text-statistics/hand-words.ts --config none --disable simd -O3 --exportRuntime \
  -o "$out/hand-words.wasm"
for target in "$@"; do
  arch=${target%-*}
  engine=${target#*-}
  dir="$out/$target"
  mkdir -p "$dir"
  ln -sf ../plain.wasm "$dir/plain.wasm"
  ln -sf ../hand-words.wasm "$dir/hand-words.wasm"
  configs="direct:direct:0 fused:direct:1 batch:direct:batch packed:pack:0 fused-packed:pack:1
    batch-shared:direct:batch-shared pack-shared:direct:pack-shared"
  if [ "$arch" = arm64 ]; then
    configs="$configs factored-shared:factored:pack-shared factored-packed:factored:pack"
  fi
  for config in $configs; do
    profile=${config%%:*}
    format=${config#*:}
    fusion=${config##*:}
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BYTE_COUNTS="${format%%:*}" \
      AS_SIMD_WORD_SCAN_FUSION="$fusion" "$asc" "$src" --config none --disable simd -O3 --exportRuntime \
      --transform ./transform -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  done
  case "$target" in
    arm64-v8|arm64-jsc) selected=factored-shared;;
    arm64-wago) selected=factored-packed;;
    x64-v8) selected=pack-shared;;
    x64-wago) selected=batch;;
  esac
  (
    unset AS_SIMD_WORD_SCAN_FUSION AS_SIMD_WORD_BYTE_COUNTS
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "$src" --config none --disable simd -O3 \
      --exportRuntime --transform ./transform -o "$dir/default.wasm"
  )
  if [ "$target" = x64-jsc ]; then
    node corpora/text-statistics/check-adaptive.mjs "$dir"
  else
    cmp "$dir/$selected.wasm" "$dir/default.wasm"
  fi
  node corpora/text-statistics/check.mjs "$dir"/*.wasm
  awk '
    function check() { if (body && (loads != 2 || loops != 1)) bad = 1; }
    /^ \(func / {
      check(); body = $2 ~ /\/(summarizeCsv|summarizeJson)$/;
      if (body) kernels++;
      loads = loops = 0;
    }
    body && $1 == "i64.load" { ++loads; }
    body && $1 == "loop" && $2 ~ /word-scans/ { ++loops; }
    END { check(); if (bad || kernels != 2) exit 1; }
  ' "$dir/fused.wat"
done
