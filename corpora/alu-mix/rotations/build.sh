#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=$1
engine=$2
root=${AS_SIMD_ROTATE_ROOT:-build/rotate-chains}
out=$root/$arch-$engine
src=corpora/alu-mix/rotations
mkdir -p "$out"
export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
modes="plain control mixed gp hand auto"
if [ "${AS_SIMD_ROTATE_MEMORY_SWEEP:-0}" = 1 ]; then
  modes="$modes gp-load gp-store gp-both"
fi
if [ "${AS_SIMD_ROTATE_PIPELINE_SWEEP:-0}" = 1 ]; then
  modes="plain auto mixed hand serial4 serial8 pipeline4 pipeline8"
fi
for mode in $modes; do
  entry=index
  set --
  case "$mode" in
    control|mixed|gp|auto|gp-*|serial*|pipeline*) set -- --transform ./transform;;
    hand) entry=hand;;
  esac
  if [ "${AS_SIMD_ROTATE_VARIABLE:-0}" = 1 ]; then
    entry=variable
    hand=0
    if [ "$mode" = hand ]; then hand=1; fi
    set -- "$@" --use "AS_SIMD_VARIABLE_HAND=$hand"
  fi
  if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
  unset AS_SIMD_MIXED_WORD_MEMORY AS_SIMD_MIXED_PIPELINE AS_SIMD_MIXED_PIPELINE_ORDER
  if [ "$mode" = auto ]; then
    unset AS_SIMD_MIXED_ROTATES
    if [ "${AS_SIMD_ROTATE_PIPELINE_SWEEP:-0}" = 1 ]; then
      # Keep the pre-interleaving default as the experiment's control.
      export AS_SIMD_MIXED_PIPELINE=0
    fi
  elif [ "${mode#pipeline}" != "$mode" ]; then
    export AS_SIMD_MIXED_ROTATES=mixed AS_SIMD_MIXED_PIPELINE="${mode#pipeline}"
    set -- "$@" -t "$out/$mode.wat"
  elif [ "${mode#serial}" != "$mode" ]; then
    export AS_SIMD_MIXED_ROTATES=mixed AS_SIMD_MIXED_PIPELINE="${mode#serial}" AS_SIMD_MIXED_PIPELINE_ORDER=serial
  elif [ "${mode#gp-}" != "$mode" ]; then
    export AS_SIMD_MIXED_ROTATES=gp AS_SIMD_MIXED_WORD_MEMORY="${mode#gp-}"
  else
    export AS_SIMD_MIXED_ROTATES="$mode"
  fi
  variable=0
  if [ "${AS_SIMD_ROTATE_VARIABLE:-0}" = 1 ] && [ "$mode" != control ]; then variable=1; fi
  bytes=0
  if [ "${AS_SIMD_ROTATE_BYTES:-0}" = 1 ]; then
    set -- "$@" --use AS_SIMD_BYTE_ROTATIONS=1
    if [ "$mode" = control ]; then unset AS_SIMD_MIXED_ROTATES; else bytes=1; fi
  fi
  AS_SIMD_MIXED_VARIABLE_ROTATES="$variable" AS_SIMD_MIXED_BYTE_ROTATES="$bytes" \
    node_modules/.bin/asc "$src/$entry.ts" --config none --enable simd -O3 "$@" -o "$out/$mode.wasm"
done
set --
for mode in $modes; do set -- "$@" "$out/$mode.wasm"; done
node corpora/check.mjs "$@"
if [ "${AS_SIMD_ROTATE_VARIABLE:-0}" = 1 ]; then set -- --rotate-distances "$@"; fi
node corpora/alu-mix/check-stores.mjs "$@"
if [ "${AS_SIMD_ROTATE_PIPELINE_SWEEP:-0}" = 1 ]; then
  if [ "$arch:$engine" = arm64:wago ]; then
    env -u AS_SIMD_MIXED_PIPELINE -u AS_SIMD_MIXED_PIPELINE_ORDER -u AS_SIMD_MIXED_ROTATES \
      node_modules/.bin/asc "$src/index.ts" --config none --enable simd -O3 --exportRuntime \
      --transform ./transform -o "$out/preset.wasm" -t "$out/preset.wat"
    awk '/^ \(func / { mixer = /\/rotateMix \(param / }
         /\(loop .*as-simd-mixed-pipeline/ { if (!mixer) exit 1; found = 1 }
         END { if (!found) exit 1 }' "$out/preset.wat"
    node --input-type=module - "$out/pipeline4.wat" "$out/preset.wat" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function hotLoop(file) {
  const lines = readFileSync(file, "utf8").split("\n").map(line => line.trim());
  const mixer = lines.findIndex(line => /^\(func .*\/rotateMix \(param /.test(line));
  assert.ok(mixer >= 0, file);
  const start = lines.findIndex((line, i) => i > mixer && /^loop .*as-simd-mixed-pipeline$/.test(line));
  assert.ok(start > mixer, file);
  const end = lines.findIndex((line, i) => i > start && /^br_if .*as-simd-mixed-pipeline$/.test(line));
  assert.ok(end > start, file);
  const locals = new Map();
  return lines.slice(start, end + 1).map(line => line.replace(/(local\.(?:get|set|tee) )\$(\d+)/g, (_, op, index) => {
    if (!locals.has(index)) locals.set(index, locals.size);
    return op + locals.get(index);
  }));
}
assert.deepEqual(hotLoop(process.argv[2]), hotLoop(process.argv[3]));
JS
    set -- "$@" "$out/preset.wasm"
  fi
  node corpora/stream-order/traps.mjs --large-groups "$@"
  for mode in pipeline4 pipeline8; do
    rg -q 'loop \$[^ ]+-as-simd-mixed-pipeline' "$out/$mode.wat"
    wasm-tools validate --features all,-relaxed-simd "$out/$mode.wasm"
    if cmp -s "$out/$mode.wasm" "$out/serial${mode#pipeline}.wasm"; then
      echo "$engine: $mode matches the guarded serial schedule" >&2
      exit 1
    fi
  done
  exit 0
fi
if cmp -s "$out/mixed.wasm" "$out/control.wasm" || cmp -s "$out/gp.wasm" "$out/mixed.wasm"; then
  echo 'Rotate schedule did not change the measured module.' >&2
  exit 1
fi
if [ "${AS_SIMD_ROTATE_MEMORY_SWEEP:-0}" = 1 ]; then
  for mode in gp-load gp-store gp-both; do
    if cmp -s "$out/gp.wasm" "$out/$mode.wasm"; then
      echo "Unchanged GP module for $mode." >&2
      exit 1
    fi
  done
fi
