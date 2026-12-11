#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
src=${UTF_AS_DIR:-../utf-as}/assembly/utf/length.ts
asc=node_modules/.bin/asc
base=build/affine-counts
out=build/affine-counts-preset
unset AS_SIMD_BATCH_AFFINE AS_SIMD_BATCH_AFFINE_LANES
export AS_SIMD_TARGET="$arch"
for engine in v8 jsc wago; do
  export AS_SIMD_ENGINE="$engine"
  dir="$out/$arch/$engine"
  mkdir -p "$dir"
  for variant in plain control handwide; do cp "$base/$arch/$engine/$variant.wasm" "$dir/"; done
  "$asc" corpora/affine-counts/index.ts --config none --enable simd -O3 --exportRuntime \
    --transform ./transform -o "$dir/selected.wasm" -t "$dir/selected.wat"
  if [ "$arch" = arm64 ]; then
    cmp "$dir/selected.wasm" "$base/$arch/$engine/wide4.wasm"
  else
    node --input-type=module - "$dir" "$base/$arch/$engine" "$engine" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [out, sweep, engine] = process.argv.slice(2);
function functions(file) {
  const text = readFileSync(file, "utf8");
  const bodies = new Map([...text.matchAll(/^ \(func (\$\S+)[^\n]*\n[\s\S]*?^ \)/gm)]
    .map(([body, label]) => [label, body]));
  return new Map([...text.matchAll(/^ \(export "([^"]+)" \(func (\$[^)]+)\)\)/gm)]
    .filter(([, name]) => !name.startsWith("__"))
    .map(([, name, label]) => [name, bodies.get(label)]));
}

const selected = functions(`${out}/selected.wat`);
const control = functions(`${sweep}/control.wat`);
const wide = functions(`${sweep}/wide4.wat`);
const changed = engine === "v8" ? ["bmpByteLength", "nonAsciiUtf16"] :
  engine === "wago" ? ["nonAsciiUtf16"] : [];
assert.equal(selected.size, 4);
for (const [name, body] of selected) {
  const measure = changed.includes(name) ? wide : control;
  assert.ok(body, name);
  assert.equal(body, measure.get(name), name);
}
JS
  fi
  for program in applications utf-as; do
    input=corpora/applications/index.ts
    if [ "$program" = utf-as ]; then input="$src"; fi
    AS_SIMD_BATCH_AFFINE=0 "$asc" "$input" --config none --enable simd -O3 --exportRuntime \
      --transform ./transform -o "$dir/$program-control.wasm"
    "$asc" "$input" --config none --enable simd -O3 --exportRuntime \
      --transform ./transform -o "$dir/$program-selected.wasm"
    cmp "$dir/$program-control.wasm" "$dir/$program-selected.wasm"
  done
  node corpora/affine-counts/check.mjs apps "$dir/plain.wasm" "$dir/control.wasm" \
    "$dir/handwide.wasm" "$dir/selected.wasm"
done
printf '%s\n' "Selected profiles matched the timed modules and preserved the 24-program cohort and pinned utf-as length module."
