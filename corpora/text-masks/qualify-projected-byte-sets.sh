#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/projected-byte-sets/qualification
json=build/corpora/json-window
utf="$out/utf-source"
asc=node_modules/.bin/asc
mkdir -p "$utf"
sh corpora/json-as/window-scan/prepare-models.sh
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -xf - -C "$utf"
cp corpora/utf-as/validator/public-entry.ts "$utf/entry.ts"
payloads="$json/upstream/assembly/__benches__/payloads"

compare() {
  if cmp -s "$1" "$2"; then
    printf '%s is byte-identical to %s\n' "$2" "$1"
  else
    printf '%s has changed Wasm\n' "$2"
  fi
}

for arch in arm64 x64; do
  for engine in v8 jsc wago; do
    dir="$out/$arch/$engine"
    mkdir -p "$dir"
    for project in 0 1; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PROJECT_BYTE_SETS="$project" \
        "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/cohort-$project.wasm"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PROJECT_BYTE_SETS="$project" \
        AS_SIMD_ASCII_RUNS=1 "$asc" "$utf/entry.ts" --config none --enable simd \
        -O3 --transform ./transform -o "$dir/utf-$project.wasm"
      for model in canada citm_catalog twitter; do
        JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          AS_SIMD_PROJECT_BYTE_SETS="$project" AS_SIMD_GROUP_SCANS=1 AS_SIMD_WINDOW_SCAN_GROUPS=1 \
          AS_SIMD_WINDOW_SCAN_PREFIX=4 "$asc" "$json/models/$model.ts" --config none --enable simd \
          -O3 --exportRuntime --transform "./$json/upstream/transform" --transform ./transform \
          -o "$dir/$model-$project.wasm"
      done
    done
    node corpora/check.mjs "$dir/cohort-0.wasm" "$dir/cohort-1.wasm"
    node corpora/utf-as/validator/run.mjs "$dir" "$payloads" check utf-0 utf-1
    for model in canada citm_catalog twitter; do
      node corpora/json-as/models.mjs "$dir/$model-0.wasm" "$dir/$model-1.wasm" \
        "$payloads/$model.min.json" --schema="$json/models/$model.schema.json" --verify
    done
    for suite in cohort utf canada citm_catalog twitter; do
      compare "$dir/$suite-0.wasm" "$dir/$suite-1.wasm"
    done
  done
done
