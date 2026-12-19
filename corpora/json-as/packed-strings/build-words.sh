#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=$1
shift
if [ "$#" -eq 0 ]; then set -- twitter; fi
out=build/json-word-writer
input=build/json-packed-strings
profiles="0 clean stream hybrid escape default"
if [ "${AS_SIMD_JSON_ESCAPE_SPLIT:-0}" = 1 ]; then
  profiles="$profiles escape-mask escape-copy escape-resume escape-unicode escape-tiered"
fi
raw_profiles="0 clean stream hybrid escape default"
if [ "${AS_SIMD_JSON_ESCAPE_PREFIX:-0}" = 1 ]; then
  profiles="escape-tiered escape-prefix"
  raw_profiles="escape-tiered escape-prefix"
fi
AS_SIMD_MODEL_PREPARE_ONLY=1 node corpora/json-as/packed-strings/build.mjs "$arch"
mkdir -p "$out/modules"
cat > "$out/raw.ts" <<'AS'
import { serializeStringRangeReservedAt_SIMD } from "../json-packed-strings/upstream/assembly/serialize/simd/string";
import { JSON } from "../json-packed-strings/upstream/assembly/index";
export { serializeStringRangeReservedAt_SIMD as emit };
export function stringify(text: string): string { return JSON.stringify<string>(text); }
AS
export JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=wago AS_SIMD_OPTIMIZE_DEBUG=1
raw_modules=""
for profile in $raw_profiles; do
  (
    unset AS_SIMD_JSON_STRING_WORDS
    if [ "$profile" != default ]; then export AS_SIMD_JSON_STRING_WORDS="$profile"; fi
    node_modules/.bin/asc "$out/raw.ts" --config none -O3 --exportRuntime \
      --transform "./$input/upstream/transform" --transform ./transform -o "$out/modules/raw-$profile.wasm" 2> "$out/raw-$profile.log"
  )
  case "$profile" in clean|stream|hybrid|escape*) rg -q 'lowered JSON string copies' "$out/raw-$profile.log" ;; esac
  raw_modules="$raw_modules $out/modules/raw-$profile.wasm"
done
node corpora/json-as/packed-strings/check.mjs --range $raw_modules
node corpora/json-as/packed-strings/check-structural-words.mjs "$input/upstream" "$out" "$arch"
jobs=""
for model in "$@"; do
  for profile in $profiles; do
    (
      unset AS_SIMD_JSON_STRING_WORDS AS_SIMD_WORD_ARITHMETIC AS_SIMD_INLINE_WORDS
      case "$profile" in
        default) ;;
        *) export AS_SIMD_JSON_STRING_WORDS="$profile" ;;
      esac
      set --
      if [ "${AS_SIMD_JSON_WORD_WAT:-0}" = 1 ]; then set -- -t "$out/modules/$model-$profile.wat"; fi
      node_modules/.bin/asc "$input/models/$model.ts" --config none -O3 --exportRuntime \
        --transform "./$input/upstream/transform" --transform ./transform "$@" \
        -o "$out/modules/$model-$profile.wasm" 2> "$out/$model-$profile.log"
      case "$profile" in clean|stream|hybrid|escape*) rg -q 'lowered JSON string copies' "$out/$model-$profile.log" ;; esac
      wasm-tools validate --features=-simd,-relaxed-simd "$out/modules/$model-$profile.wasm"
    ) &
    jobs="$jobs $!"
  done
  failed=0
  for job in $jobs; do wait "$job" || failed=1; done
  test "$failed" -eq 0
  jobs=""
done
