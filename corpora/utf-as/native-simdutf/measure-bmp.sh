#!/bin/sh
set -eu
out=${1:?results directory}
wago=${2:?Wago runner}
mode=${3:---encode-bmp}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
utf=${UTF_AS_DIR:-../utf-as}
json=${JSON_PAYLOADS:-../json-as/assembly/__benches__/payloads}
wasm=${UTF_WASM_DIR:-build/utf-as-v-simdutf}
mkdir -p "$out"
set -- stock bmp-control-wago bmp-hand bmp-auto-wago
case "$mode" in
  --swar-bmp|--swar-bmp-entry|--swar-bmp-heading)
    batch=scalar-bmp
    set -- stock scalar-control scalar-packed scalar-bmp
    if [ "$mode" != --swar-bmp ]; then
      batch=scalar-bmp-entry
      set -- "$@" scalar-bmp-entry
    fi
    if [ "$mode" = --swar-bmp-heading ]; then
      batch=scalar-bmp-heading
      set -- "$@" scalar-bmp-heading
    fi
    export UTF_BENCH_LATE_RUNS=1
    ;;
  --encode-bmp) batch=encode ;;
  --encode-masks) batch=encode-masks; set -- "$@" bmp-mask-hand bmp-mask-wago bmp-mask-pack-wago ;;
  --encode-bmp-groups) batch=encode-masks; set -- "$@" bmp-mask-hand bmp-mask-wago bmp-mask-pack-wago \
    bmp-shipping-wago bmp-pair-wago bmp-quad-wago ;;
  --encode-bmp-stores) batch=encode-bmp-stores; set -- stock bmp-store-control-wago bmp-store-pair-overlap-wago \
    bmp-store-pair-split-wago bmp-store-pair-tile-wago bmp-store-quad-tile-wago bmp-store-pair-tile-resume-wago \
    bmp-store-pair-cold-overlap-wago bmp-store-quad-cold-tile-wago ;;
  --encode-bmp-public-probe) batch=encode-bmp-stores; set -- stock bmp-store-control-wago \
    bmp-store-pair-cold-overlap-wago bmp-store-pair-public-overlap-wago ;;
  --encode-bmp-public-entry) batch=encode-bmp-stores; set -- stock bmp-store-control-wago \
    bmp-store-pair-public-overlap-wago bmp-store-pair-public-entry-wago ;;
  --encode-bmp-public-tail) batch=encode-bmp-stores; set -- stock bmp-store-control-wago \
    bmp-store-pair-public-entry-wago bmp-store-pair-public-tail-wago ;;
  --encode-bmp-isolated-tail) batch=encode-bmp-stores; set -- stock bmp-store-control-wago \
    bmp-store-pair-public-tail-wago bmp-store-pair-public-tail-isolated-wago ;;
  --encode-fields) batch=encode-masks; set -- stock bmp-fields-control-wago bmp-fields-hand bmp-fields-auto-wago ;;
  --encode-probes) batch=encode-masks; set -- stock encode-probes-control-wago encode-probes-lazy-wago encode-probes-reuse-wago ;;
  --encode-lengths) batch=encode-masks; set -- stock encode-lengths-0-wago encode-lengths-popcount-wago encode-lengths-packed-wago ;;
  --encode-high-masks) batch=encode-masks; set -- stock encode-high-control-wago encode-high-compare-wago encode-high-shift-wago ;;
  --full-masks) batch=encode; set -- full-mask-stock full-mask-0-wago full-mask-1-wago ;;
  --encode-two) batch=encode-two; set -- stock encode-two-control-wago encode-two-fields-wago encode-two-entry-wago encode-two-resume-wago encode-two-compact-wago ;;
  --encode-two-prefix) batch=encode-two; set -- stock encode-two-control-wago encode-two-entry-wago encode-two-prefix-wago ;;
  --encode-two-mixed) batch=encode-two; set -- stock encode-two-control-wago encode-two-prefix-wago encode-two-prefix-mixed-wago ;;
  --encode-two-padding)
    batch=encode-two
    set -- stock encode-two-control-wago encode-two-prefix-wago encode-two-prefix-deferred-wago
    set -- "$@" encode-two-prefix-mixed-wago encode-two-prefix-mixed-deferred-wago
    ;;
  --encode-two-wide)
    batch=encode-two
    set -- stock encode-two-control-wago encode-two-prefix-deferred-wago encode-two-prefix-wide-wago
    set -- "$@" encode-two-prefix-mixed-deferred-wago encode-two-prefix-mixed-wide-wago
    ;;
  --encode-two-inline)
    batch=encode-two
    set -- stock encode-two-control-wago encode-two-prefix-wide-wago encode-two-prefix-mixed-wide-wago
    set -- "$@" encode-two-inline-wago encode-two-inline-word-wago
    ;;
  --encode-two-public)
    batch=encode-two
    set -- stock encode-two-control-wago encode-two-prefix-wide-wago encode-two-prefix-mixed-wide-wago encode-two-public-wago
    ;;
  *) exit 2 ;;
esac
for order in forward reverse; do
  node corpora/utf-as/native-simdutf/compare.mjs "$order" "$mode" > "$out/v8-$order.jsonl"
  "${AS_SIMD_BUN:-bun}" corpora/utf-as/native-simdutf/compare.mjs "$order" "$mode" > "$out/jsc-$order.jsonl"
  node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
    > "$out/wago-$order-host.json"
  UTF_BENCH_NATIVE_BATCH="$batch" UTF_BENCH_WIKIPEDIA="$utf/assembly/__benches__/fixtures/simdutf" \
    "$wago" "$wasm" "$json" "$order" "$revision" "$@" \
    > "$out/wago-$order.jsonl"
done
