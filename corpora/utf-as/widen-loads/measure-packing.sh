#!/bin/sh
set -eu
arch=$1
payloads=$2
out=$3
wago=$4
shift 4
profiles="${*:-plain hand packed dot hybrid hybrid-dot half words}"
root=${UTF_PACKING_DIR:-build/utf-packing}
mkdir -p "$out"
export UTF_BENCH_DECODE_ONLY=1 UTF_BENCH_SURROGATES=1
for order in forward reverse; do
  node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()));' \
    > "$out/$arch-host-$order.json"
  for engine in v8 jsc; do
    runtime=node
    if [ "$engine" = jsc ]; then runtime=bun; fi
    dir="$root/$arch-$engine"
    for profile in $profiles; do
      set -- "$dir/fused.wasm" "$dir/$profile.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runtime" corpora/utf-as/run.mjs "$@" \
        > "$out/$arch-$engine-$profile-synthetic-$order.jsonl"
      UTF_BENCH_PAYLOADS="$payloads" "$runtime" corpora/utf-as/run.mjs "$@" \
        > "$out/$arch-$engine-$profile-documents-$order.jsonl"
      UTF_BENCH_LATE_RUNS=1 "$runtime" corpora/utf-as/run.mjs "$@" \
        > "$out/$arch-$engine-$profile-late-$order.jsonl"
    done
  done
  UTF_BENCH_LATE_RUNS=1 "$wago" "$root/$arch-wago" "$payloads" "$order" \
    227dfd64ddb3760ae8547eb69a27da38c6cd8676 fused $profiles \
    > "$out/$arch-wago-$order.jsonl"
done
