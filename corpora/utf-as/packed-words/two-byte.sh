#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."

arch=${1:?pass arm64 or x64}
action=${2:?pass build or measure}
mode=${AS_SIMD_UTF8_TWO_BYTE_MODE:-two-byte}
case "$mode" in two-byte|two-byte-entry) ;; *) exit 2 ;; esac
out="build/utf-$mode"
src="$out/source"
payloads=assembly/__benches__/payloads
documents=assembly/__benches__/fixtures/simdutf
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
export AS_SIMD_UTF8_FIXED_DOCS="$out/documents" AS_SIMD_UTF8_MANAGED_INPUT=1

if [ "$action" = build ]; then
  mkdir -p "$src" "$out/json" "$out/documents"
  git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
    tar -x -C "$src"
  git -C "${JSON_AS_DIR:-../json-as}" archive 05a114f0f7223ee59513ea6c56a856933496fa58 \
    "$payloads/canada.min.json" "$payloads/citm_catalog.min.json" "$payloads/twitter.min.json" |
    tar -x -C "$out/json"
  docs=${UTF_FIXED_DOCS_DIR:-${UTF_AS_DIR:-../utf-as}/$documents}
  for name in chinese japanese russian korean; do
    cp "$docs/$name.html" "$out/documents/$name.html"
  done
  cp corpora/utf-as/validator/entry.ts "$src/direct-entry.ts"
  cp corpora/utf-as/validator/public-entry.ts "$src/public-entry.ts"
  cp corpora/utf-as/packed-words/scratch-entry.ts "$src/scratch-entry.ts"
  asc=node_modules/.bin/asc
  "$asc" "$src/public-entry.ts" --config none --enable simd --exportRuntime -O3 -o "$out/$arch-plain.wasm"
  for engine in v8 jsc wago; do
    (
      unset AS_SIMD_UTF8_SWAR_VALIDATION
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "$src/direct-entry.ts" \
        --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-$engine-current.wasm"
    )
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF8_SWAR_VALIDATION="$mode" "$asc" "$src/direct-entry.ts" \
      --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-$engine-$mode.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$arch-$engine-$mode.wasm"
    if cmp -s "$out/$arch-$engine-current.wasm" "$out/$arch-$engine-$mode.wasm"; then
      echo "Expected a different validator for $arch-$engine" >&2
      exit 1
    fi
    node corpora/utf-as/validator/run.mjs "$out" "$out/json/$payloads" check \
      "$arch-plain" "$arch-$engine-current" "$arch-$engine-$mode"
  done
  for schedule in 0 "$mode"; do
    AS_SIMD_TARGET="$arch" AS_SIMD_UTF8_SWAR_VALIDATION="$schedule" "$asc" "$src/scratch-entry.ts" \
      --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-check-$schedule.wasm"
  done
  node corpora/utf-as/packed-words/check.mjs "$out/$arch-check-0.wasm" "$out/$arch-check-$mode.wasm"
elif [ "$action" = measure ]; then
  wago=${3:?pass the UTF-8 Wago validator runner}
  receipts="$out/results-$arch"
  export AS_SIMD_UTF8_ROUND_BYTES=16777216
  mkdir -p "$receipts"
  for order in forward reverse; do
    for engine in v8 jsc; do
      if [ "$engine" = v8 ]; then runtime=node; else runtime=bun; fi
      "$runtime" corpora/utf-as/validator/run.mjs "$out" "$out/json/$payloads" "$order" \
        "$arch-plain" "$arch-$engine-current" "$arch-$engine-$mode" > "$receipts/$arch-$runtime-$order.jsonl"
    done
    "$wago" "$out" "$out/json/$payloads" "$order" "$revision" \
      "$arch-plain" "$arch-wago-current" "$arch-wago-$mode" > "$receipts/$arch-wago-$order.jsonl"
  done
else
  exit 2
fi
