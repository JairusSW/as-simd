#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=${1:?arm64 or x64}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
out="build/packed-saturation-unsigned/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
action=${2:?build, modules, measure, or verify}
case "$action" in
  build|modules)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control word pair; do
        set -- --disable simd --transform ./transform
        if [ "$profile" = plain ]; then set -- --enable simd; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_UNSIGNED_SAT_STREAM="$profile" \
          node_modules/.bin/asc corpora/saturating-mix/packed/unsigned.ts --config none "$@" \
            -O3 --exportRuntime -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      for profile in control word pair; do
        if grep -Eq '^[[:space:]]+(v128|[if][0-9]+x[0-9]+)\.' "$dir/$profile.wat"; then
          echo "$dir/$profile.wasm contains SIMD instructions" >&2
          exit 1
        fi
      done
      for profile in word pair; do
        if ! grep -Eq '__as_simd_wordsSatStream[0-9]+' "$dir/$profile.wat" ||
           ! grep -Eq '__as_simd_wordsIndexedSatStream[0-9]+' "$dir/$profile.wat"; then
          echo "$dir/$profile.wat is missing a cursor or indexed saturation stream" >&2
          exit 1
        fi
      done
      node corpora/saturating-mix/packed/check.mjs "$dir" --unsigned control word pair
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/word.wasm" "$dir/pair.wasm"
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/control.wasm" "$dir/word.wasm" "$dir/pair.wasm"
    done
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
const bytes = Buffer.alloc(65536);
let state = 0x70697865;
for (let offset = 0; offset < bytes.length; offset += 2) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  bytes.writeUInt16LE(state >>> 16, offset);
}
writeFileSync(process.argv[2], bytes);
JS
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" AS_SIMD_PAIRED_BASELINES="plain control" \
        sh corpora/measure-paired-streams.sh "$out" packed-saturation-unsigned "$revision" word pair
    done
    ;;
  verify)
    unset AS_SIMD_WORD_UNSIGNED_SAT_STREAM
    expected=control
    if [ "$arch" = x64 ]; then expected=word; fi
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/saturating-mix/packed/unsigned.ts --config none --disable simd --transform ./transform \
          -O3 --exportRuntime -o "$dir/default.wasm"
      cmp "$dir/$expected.wasm" "$dir/default.wasm"
      echo "$arch/$engine default matches $expected byte for byte"
    done
    ;;
  *) exit 2 ;;
esac
