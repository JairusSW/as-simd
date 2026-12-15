#!/bin/sh
set -eu

arch=${1:-arm64}
runner=${2:?pass the Wago validator runner}
out=${UTF_FIXED_MODULES:-build/utf-fixed-validator}
receipts="$out/results/$arch"
payloads="$out/json/assembly/__benches__/payloads"
mkdir -p "$receipts"
export AS_SIMD_UTF8_ROUND_BYTES=16777216 AS_SIMD_UTF8_MANAGED_INPUT=1
export AS_SIMD_UTF8_FIXED_DOCS="$out/source/assembly/__benches__/fixtures/simdutf"
suite=fixed
if [ "${UTF_FIXED_ENTRY_ONLY:-0}" = 1 ]; then suite=fixed-entry; fi
if [ "${UTF_FIXED_ENTRY_ONLY:-0}" = call ]; then suite=fixed-entry-call; fi
if [ "${UTF_FIXED_ENTRY_ONLY:-0}" = latin ]; then suite=latin-entry; fi
for spec in v8:node jsc:bun wago:wago; do
  engine=${spec%:*}
  command=${spec#*:}
  set -- "$arch-plain" "$arch-$engine-current" "$arch-$engine-fixed" "$arch-$engine-latin"
  if [ "$suite" = fixed-entry ]; then set -- "$arch-plain" "$arch-$engine-current" "$arch-$engine-entry"; fi
  if [ "$suite" = fixed-entry-call ]; then set -- "$arch-plain" "$arch-$engine-current" "$arch-$engine-entry-call"; fi
  if [ "$suite" = latin-entry ]; then set -- "$arch-plain" "$arch-$engine-current" "$arch-$engine-latin-entry"; fi
  for order in forward reverse; do
    if [ "$command" = wago ]; then
      "$runner" "$out" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@"
    else
      "$command" corpora/utf-as/validator/run.mjs "$out" "$payloads" "$order" "$@"
    fi > "$receipts/$arch-$command-$order.jsonl"
  done
done
node corpora/utf-as/packed-words/report.mjs "$out" "$payloads" "$receipts" "$suite" > "$receipts/summary.jsonl"
