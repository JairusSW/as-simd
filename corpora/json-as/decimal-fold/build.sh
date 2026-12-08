#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=$PWD
out=build/json-number
fixture=corpora/json-as/decimal-fold
arch=${1:-x64}
mkdir -p "$out"
sh corpora/json-as/window-scan/prepare-models.sh
staging=build/corpora/json-window
upstream="$root/$staging/upstream"
model="$staging/models/canada-decimal.ts"
cat "$staging/models/canada.ts" "$fixture/coordinates.ts" > "$model"
asc=node_modules/.bin/asc
export JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET="$arch"
for profile in plain current gp simd 0 1 2; do
  set -- --transform "$upstream/transform" --transform ./transform
  mode=
  case "$profile" in
    plain) set -- --transform "$upstream/transform";;
    gp|simd) mode=$profile;;
    0|1|2)
      set -- --use "FRACTION_MODE=$profile" --transform "$upstream/transform" \
        --transform "./$fixture/inject.mjs" --transform ./transform;;
  esac
  AS_SIMD_DECIMAL_FOLD="$mode" "$asc" "$model" --config none --enable simd -O3 \
    --exportRuntime "$@" -o "$out/canada-$profile.wasm"
done
cp "$fixture/digits.ts" "$out/digits.ts"
for mode in current gp simd; do
  AS_SIMD_DECIMAL_FOLD="$mode" "$asc" "$out/digits.ts" --config none --enable simd -O3 \
    --transform ./transform -o "$out/digits-$mode.wasm"
done
for mode in 0 1 2; do
  "$asc" "$fixture/fraction.ts" --config none --enable simd -O3 --use "FRACTION_MODE=$mode" \
    -o "$out/decimal-$mode.wasm"
done
node "$fixture/check.mjs" "$out"
payload="$upstream/assembly/__benches__/payloads/canada.min.json"
set -- "$out/canada-current.wasm"
for profile in plain gp simd 0 1 2; do
  node corpora/json-as/models.mjs "$out/canada-current.wasm" "$out/canada-$profile.wasm" \
    "$payload" "--schema=$staging/models/canada.schema.json" --verify
  set -- "$@" "$out/canada-$profile.wasm"
done
node "$fixture/check-coordinates.mjs" "$payload" "$@"
