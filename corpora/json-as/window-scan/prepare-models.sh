#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
src=$(cd "${JSON_AS_DIR:-../json-as}" && pwd)
target="$PWD/build/corpora/json-window/upstream"
rev=05a114f0f7223ee59513ea6c56a856933496fa58
mkdir -p "$target"
git -C "$src" archive "$rev" assembly bench lib transform package.json |
  tar -x -C "$target"
ln -sfn "$src/node_modules" "$target/node_modules"
JSON_AS_DIR="$target" AS_SIMD_MODEL_OUT=build/corpora/json-window/models \
  AS_SIMD_MODEL_PREPARE_ONLY=1 node corpora/json-as/build-models.mjs canada citm_catalog twitter
