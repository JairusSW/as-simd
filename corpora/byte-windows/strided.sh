#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_STRIDED_DIR:-build/strided-windows/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
round=4194304
profiles="hand pairs4 pairs-stream4-index roll-lanes-stream4-index tree-load4 word-control word-stream"

if [ "$action" = build ]; then
  asc=node_modules/.bin/asc
  source=corpora/byte-windows/strided.ts
  mkdir -p "$out"
  "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$out/plain.wasm"
  "$asc" corpora/byte-windows/strided-hand.ts --config none --enable simd --exportRuntime -O3 -o "$out/hand.wasm"
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    cp "$out/plain.wasm" "$out/hand.wasm" "$dir"
    for layout in pairs4 pairs-stream4-index roll-lanes-stream4-index tree-load4; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_STRIDED_WINDOWS=1 \
        AS_SIMD_NATIVE_WINDOWS="$layout" AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=64 \
        "$asc" "$source" --config none --enable simd --exportRuntime -O3 --transform ./transform \
        -o "$dir/$layout.wasm" -t "$dir/$layout.wat"
      expected=4
      if [ "$layout" = tree-load4 ]; then expected=5; fi
      test "$(rg -c 'loop .*as-simd-native-windows' "$dir/$layout.wat")" -eq "$expected"
    done
    for profile in word-control word-stream; do
      windows=0
      strided=0
      if [ "$profile" = word-stream ]; then windows=stream; strided=1; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_WINDOWS="$windows" \
        AS_SIMD_WORD_STRIDED_WINDOWS="$strided" \
        "$asc" "$source" --config none --disable simd --exportRuntime -O3 --transform ./transform \
        -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    done
    if cmp -s "$dir/word-control.wasm" "$dir/word-stream.wasm"; then
      echo "No SIMD-free windows were fused for $arch/$engine." >&2
      exit 1
    fi
    node corpora/byte-windows/check-native.mjs --wide --large "$dir/plain.wasm" "$dir/hand.wasm" \
      "$dir/pairs4.wasm" "$dir/pairs-stream4-index.wasm" "$dir/roll-lanes-stream4-index.wasm" "$dir/tree-load4.wasm" \
      "$dir/word-control.wasm" "$dir/word-stream.wasm"
  done
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/byte-windows/wago.go "$revision"
  exit
fi

if [ "$action" = verify-default ]; then
  test "$arch" = x64
  unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS AS_SIMD_NATIVE_STRIDED_WINDOWS
  unset AS_SIMD_WORD_WINDOWS AS_SIMD_WORD_STRIDED_WINDOWS
  for engine in v8 jsc wago; do
    for feature in native word; do
      if [ "$feature" = native ]; then simd=--enable; else simd=--disable; fi
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/byte-windows/strided.ts \
        --config none "$simd" simd --exportRuntime -O3 --transform ./transform -o "$out/$engine/default-$feature.wasm"
    done
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$engine/default-word.wasm"
    node corpora/byte-windows/check-native.mjs --wide --large "$out/plain.wasm" \
      "$out/$engine/default-native.wasm" "$out/$engine/default-word.wasm"
    node --input-type=module - "$out/$engine" "$engine" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, engine] = process.argv.slice(2);
const modules = new Map();
function body(profile, name) {
  if (!modules.has(profile)) modules.set(profile, b.readBinary(readFileSync(`${dir}/${profile}.wasm`)));
  const m = modules.get(profile);
  const exp = b.getExportInfo(m.getExport(name));
  return b.emitText(b.getFunctionInfo(m.getFunction(exp.value)).body)
    .replace(/__as_simd_wordsWindow\d+(?:\$\d+)?/g, "__as_simd_wordsWindow");
}
for (const name of ["rgbDilate", "rgbaErode", "stereoMin", "stereoPeak", "rgbaDilate5"]) {
  const native = name === "rgbaDilate5" ? "tree-load4" : engine === "jsc" && ["rgbaErode", "stereoMin"].includes(name)
    ? "pairs4" : "roll-lanes-stream4-index";
  const word = engine === "jsc" && name === "stereoMin" ? "word-control" : "word-stream";
  assert.equal(body("default-native", name), body(native, name), `${engine}/${name} native schedule`);
  assert.equal(body("default-word", name), body(word, name), `${engine}/${name} packed-word schedule`);
}
modules.forEach(module => module.dispose());
console.log(`${engine}: default interleaved windows match the measured function bodies.`);
NODE
  done
  exit
fi

test "$action" = measure
input=${3:?input file}
mkdir -p "$out/results"
for size in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      program=node
      if [ "$engine" = jsc ]; then program=${AS_SIMD_BUN:-bun}; fi
      for profile in $profiles; do
        dir="$out/$engine"
        baseline=plain
        if [ "$profile" = word-stream ]; then baseline=word-control; fi
        if [ "$order" = forward ]; then set -- "$baseline" "$profile"; else set -- "$profile" "$baseline"; fi
        AS_SIMD_BUFFER_PHASE=0 "$program" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" \
          "$input" "$size" "$round" > "$out/results/$engine-$baseline-$profile-$order-$size.jsonl"
      done
    done
    AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$round" AS_SIMD_WINDOW_SUITE=strided \
      "$out/runner/wago" "$out/wago" "$input" "$order" "$revision" plain $profiles > "$out/results/wago-$order-$size.jsonl"
  done
done
