#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
root=build/batch-single/$arch
asc=node_modules/.bin/asc
mkdir -p "$root"
if [ "${2:-}" = misses ]; then
  root=build/batch-single-misses/$arch
  engines="v8 jsc"
  if [ "$arch" = arm64 ]; then engines="$engines wago"; fi
  for engine in $engines; do
    dir="$root/$engine"
    mkdir -p "$dir"
    "$asc" corpora/handwritten/index.ts --config none --enable simd -O3 --exportRuntime -o "$dir/hand.wasm"
    for mode in 0 1; do
      profile=control
      if [ "$mode" = 1 ]; then profile=misses; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_BATCH_COUNT_MISSES="$mode" \
        "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/$profile.wasm"
    done
    node corpora/check.mjs "$dir/hand.wasm" "$dir/control.wasm" "$dir/misses.wasm"
    node corpora/batch-single/check.mjs "$dir/hand.wasm" "$dir/control.wasm" "$dir/misses.wasm"
    node corpora/batch-single/check-misses.mjs "$dir/control.wasm" "$dir/misses.wasm"
    (
      unset AS_SIMD_BATCH_COUNT_MISSES
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/default.wasm"
    )
    chosen=control
    if [ "$arch" = arm64 ]; then chosen=misses; fi
    cmp "$dir/default.wasm" "$dir/$chosen.wasm"
    if [ "$engine" = wago ]; then
      cp "$dir/control.wasm" "$dir/plain.wasm"
      cp "$dir/misses.wasm" "$dir/wago.wasm"
      node --input-type=module - "$dir" <<'JS'
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const dir = process.argv[2];
const sha256 = Object.fromEntries(["plain", "hand", "wago"].map(profile =>
  [profile, createHash("sha256").update(readFileSync(`${dir}/${profile}.wasm`)).digest("hex")]));
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const asc = execFileSync("node_modules/.bin/asc", ["--version"], { encoding: "utf8" }).trim();
writeFileSync(`${dir}/manifest.json`, JSON.stringify({ arch: "arm64", commit, asc, sha256 }, null, 2) + "\n");
JS
    fi
  done
  exit
fi
build_mode() {
  mode=$1
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_BATCH_SINGLE="$mode" \
    "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
    --transform ./transform -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
  test "$(rg -c 'loop \$[^ ]+-lane-count$' "$dir/$mode.wat")" -gt 0
}
if [ "${2:-}" = refine ]; then
  for engine in v8 jsc wago; do
    dir="$root/$engine"
    build_mode simple
    build_mode compare
    node corpora/check.mjs "$dir/plain.wasm" "$dir/simple.wasm" "$dir/compare.wasm"
    node corpora/batch-single/check.mjs "$dir/plain.wasm" "$dir/simple.wasm" "$dir/compare.wasm"
  done
  exit
fi
"$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime -o "$root/plain.wasm"
"$asc" corpora/handwritten/index.ts --config none --enable simd -O3 --exportRuntime -o "$root/hand.wasm"
"$asc" corpora/batch-single/hand-batch.ts --config none --enable simd -O3 --exportRuntime -o "$root/hand-batch.wasm"
for engine in v8 jsc wago; do
  dir="$root/$engine"
  mkdir -p "$dir"
  cp "$root/plain.wasm" "$root/hand.wasm" "$root/hand-batch.wasm" "$dir/"
  for width in 0 2 4 8; do
    profile=lanes$width
    if [ "$width" = 0 ]; then profile=control; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_BATCH_SINGLE="$width" \
      "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
      --transform ./transform -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    if [ "$width" != 0 ]; then
      test "$(rg -c 'loop \$[^ ]+-lane-count$' "$dir/$profile.wat")" -eq 11
    fi
  done
  node corpora/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/hand-batch.wasm" "$dir/control.wasm" "$dir"/lanes*.wasm
  node corpora/batch-single/check.mjs "$dir/plain.wasm" "$dir/hand-batch.wasm" "$dir/control.wasm" "$dir"/lanes*.wasm
  node corpora/batch-single/check-code.mjs "$dir/control.wat" "$dir"/lanes*.wat
  expected=control
  if [ "$arch" = arm64 ]; then
    expected=lanes4
    if [ "$engine" = wago ]; then expected=lanes8; fi
  elif [ "$engine" != wago ]; then
    build_mode simple
    expected=simple
  fi
  (
    unset AS_SIMD_BATCH_SINGLE
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" corpora/applications/index.ts --config none \
      --enable simd -O3 --exportRuntime --transform ./transform -o "$dir/default.bin"
  )
  cmp "$dir/$expected.wasm" "$dir/default.bin"
done
for width in 0 4; do
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_BATCH_SINGLE="$width" \
    "$asc" corpora/batch-single/live.ts --config none --enable simd -O3 --transform ./transform \
    -o "$root/live-$width.wasm" -t "$root/live-$width.wat"
done
test "$(rg -c 'loop \$[^ ]+-lane-count$' "$root/live-4.wat")" -eq 1
node corpora/batch-single/check-live.mjs "$root/live-0.wasm" "$root/live-4.wasm"
