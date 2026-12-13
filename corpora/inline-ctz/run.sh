#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
width=${AS_SIMD_CTZ_WIDTH:-64}
candidate=${AS_SIMD_CTZ_PROFILE:-1}
case "$width" in
  32) root="$PWD/build/inline-ctz32" ;;
  64) root="$PWD/build/inline-ctz" ;;
  *) exit 2 ;;
esac
case "$width:$candidate" in 32:1|32:halfword|64:1) ;; *) exit 2 ;; esac
classic=$(cd "${AS_SIMD_CLASSIC_DIR:-build/json-classic}" && pwd)
upstream="$classic/upstream"
models="$classic/models"
inputs="$upstream/assembly/__benches__/payloads"
mkdir -p "$root"

build_json() {
  input=$1 output=$2
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 \
    JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 \
    node_modules/.bin/asc "$input" --config none --enable simd --exportRuntime \
      -O3 --enable bulk-memory --noAssert --uncheckedBehavior always \
      --transform "$upstream/transform" --transform ./transform -o "$output.tmp"
  wasm-opt "$output.tmp" -o "$output" -O4 -tnh -iit -ifwl -s 0 --enable-simd \
    --enable-bulk-memory --enable-nontrapping-float-to-int --enable-tail-call \
    --enable-sign-ext --enable-mutable-globals
  rm "$output.tmp"
}

build_family() (
  family=$1 mode=$2
  if [ "$mode" = default ]; then
    unset AS_SIMD_INLINE_CTZ64 AS_SIMD_INLINE_CTZ32 AS_SIMD_PACKED_LANE_COUNT
    if [ "$width" = 64 ]; then export AS_SIMD_INLINE_CTZ32=0; fi
  elif [ "$width" = 32 ]; then
    export AS_SIMD_INLINE_CTZ64=1 AS_SIMD_INLINE_CTZ32="$mode"
  else
    export AS_SIMD_INLINE_CTZ64="$mode" AS_SIMD_INLINE_CTZ32=0
  fi
  module="$root/$family-$mode.wasm"
  case "$family" in
    utf)
      AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 node_modules/.bin/asc "$root/src/utf.ts" --config none \
        -O3 --disable simd --exportRuntime --transform ./transform -o "$module"
      ;;
    digits) build_json "$root/src/digits.ts" "$module" ;;
    match)
      AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 node_modules/.bin/asc corpora/first-match/plain.ts \
        --config none -O3 --enable simd --transform ./transform -o "$module"
      ;;
    canada|twitter|citm_catalog) build_json "$models/$family.ts" "$module" ;;
    *) exit 2 ;;
  esac
)

case "${1:-}" in
  prepare)
    mkdir -p "$root/src" "$root/utf-as"
    ln -sfn "$upstream" "$root/upstream"
    git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
      tar -x -C "$root/utf-as"
    cp corpora/inline-ctz/utf.ts "$root/src/utf.ts"
    cp corpora/json-as/digit-runs/entry.ts "$root/src/digits.ts"
    mkdir -p build/json-digits
    if [ ! -e build/json-digits/upstream ]; then ln -s "$upstream" build/json-digits/upstream; fi
    node corpora/json-as/digit-runs/fixtures.mjs
    ;;
  build)
    family=${2:?utf, digits, or a Classic model name}
    if [ "$candidate" = 1 ] || [ ! -s "$root/$family-0.wasm" ]; then build_family "$family" 0; fi
    build_family "$family" "$candidate"
    if cmp -s "$root/$family-0.wasm" "$root/$family-$candidate.wasm"; then
      echo "No inline ctz change for $family." >&2
      exit 1
    fi
    ;;
  verify-default)
    family=${2:?utf, digits, or a Classic model name}
    build_family "$family" default
    cmp "$root/$family-default.wasm" "$root/$family-$candidate.wasm"
    ;;
  verify)
    node corpora/json-as/digit-runs/check.mjs "$root" digits-0 "digits-$candidate"
    if [ "$candidate" = 1 ]; then
      if [ "$width" = 32 ]; then node corpora/first-match/run.mjs "$root"/match-[01].wasm --verify; fi
      UTF_BENCH_SURROGATES=1 UTF_BENCH_FIXED_WIDTH=1 node corpora/utf-as/run.mjs "$root"/utf-[01].wasm --verify
      UTF_BENCH_PAYLOADS="$inputs" node corpora/utf-as/run.mjs "$root"/utf-[01].wasm --verify
    fi
    for fixture in canada.min canada.pretty twitter.min citm_catalog.min; do
      model=${fixture%.*}
      node corpora/json-as/models.mjs "$root/$model-0.wasm" "$root/$model-$candidate.wasm" "$inputs/$fixture.json" \
        "--schema=$models/$model.schema.json" --validate --verify
    done
    ;;
  measure)
    out=${2:?results directory}
    mkdir -p "$out"
    snapshot() {
      node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))'
    }
    snapshot > "$out/host-start.json"
    families="utf digits"
    if [ "$candidate" = halfword ]; then families=digits; fi
    for order in forward reverse; do
      for family in $families; do
        set -- "$root/$family-0.wasm" "$root/$family-$candidate.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        if [ "$family" = utf ]; then
          UTF_BENCH_SURROGATES=1 UTF_BENCH_FIXED_WIDTH=1 node corpora/utf-as/run.mjs "$@" > "$out/utf-seeds-$order.jsonl"
          UTF_BENCH_PAYLOADS="$inputs" node corpora/utf-as/run.mjs "$@" > "$out/utf-documents-$order.jsonl"
        else
          for fixture in build/json-digits/input/*.utf16le; do
            name=${fixture##*/}
            node corpora/json-as/structural/run.mjs "$fixture" "$@" > "$out/digits-${name%.utf16le}-$order.jsonl"
          done
        fi
      done
      for fixture in canada.min canada.pretty twitter.min citm_catalog.min; do
        model=${fixture%.*}
        set -- "$root/$model-0.wasm" "$root/$model-$candidate.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        node corpora/json-as/models.mjs "$@" "$inputs/$fixture.json" \
          "--schema=$models/$model.schema.json" --validate > "$out/classic-$fixture-$order.jsonl"
      done
      if [ "$width" = 32 ] && [ "$candidate" = 1 ]; then
        for tier in default turbofan; do
          set -- "$root/match-0.wasm" "$root/match-1.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          flags=
          if [ "$tier" = turbofan ]; then flags=--no-liftoff; fi
          node $flags corpora/first-match/run.mjs "$@" > "$out/match-$tier-$order.jsonl"
        done
      fi
    done
    snapshot > "$out/host-end.json"
    ;;
  *) exit 2 ;;
esac
