#!/bin/sh
set -eu
root=$(cd "${AS_SIMD_CLASSIC_DIR:-build/json-classic}" && pwd)
upstream="$root/upstream"
models="$root/models"
digit="$root/digit-runs"
inputs="$upstream/assembly/__benches__/payloads"
mkdir -p "$digit"
case "${1:-}" in
  build|verify-default)
    if [ "$1" = build ]; then
      export AS_SIMD_JSON_DIGITS=hybrid
      suffix=
    else
      unset AS_SIMD_JSON_DIGITS
      suffix=-default
    fi
    for name in canada poet twitter; do
      path="$digit/$name$suffix.wasm"
      JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 \
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 \
        node_modules/.bin/asc "$models/$name.ts" --config none --enable simd --exportRuntime \
          -O3 --enable bulk-memory --noAssert --uncheckedBehavior always \
          --transform "$upstream/transform" --transform ./transform -o "$path.tmp"
      wasm-opt "$path.tmp" -o "$path" -O4 -tnh -iit -ifwl -s 0 --enable-simd \
        --enable-bulk-memory --enable-nontrapping-float-to-int --enable-tail-call \
        --enable-sign-ext --enable-mutable-globals
      if [ "$1" = verify-default ]; then cmp "$path" "$digit/$name.wasm"; fi
    done
    ;;
  measure)
    results=${2:?results directory}
    mkdir -p "$results"
    for fixture in canada.min canada.pretty poet.min twitter.min; do
      name=${fixture%.*}
      for profile in native classic-v8; do
        baseline="$models/$name-$profile.wasm"
        candidate="$digit/$name.wasm"
        for order in forward reverse; do
          if [ "$order" = forward ]; then set -- "$baseline" "$candidate"
          else set -- "$candidate" "$baseline"; fi
          node corpora/json-as/models.mjs "$@" "$inputs/$fixture.json" --validate \
            "--schema=$models/$name.schema.json" > "$results/$fixture-$profile-$order.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
