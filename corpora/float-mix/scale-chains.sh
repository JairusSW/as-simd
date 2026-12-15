#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_SCALE_CHAINS_DIR:-build/scale-chains/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
profiles="plain native-control hand tile2 tile4 tile8 control word"
adaptive=0
case "$action" in
  *-adaptive) adaptive=1; action=${action%-adaptive} ;;
esac
if [ "$action" = verify-default ] && [ "$arch" = x64 ]; then adaptive=1; fi
if [ "$adaptive" = 1 ]; then
  out=${AS_SIMD_SCALE_CHAINS_DIR:-build/scale-chains-adaptive/$arch}
  profiles="plain native-control tile8 probe8 adaptive8"
fi

if [ "$action" = build ]; then
  asc=node_modules/.bin/asc
  mkdir -p "$out"
  if [ "$adaptive" = 1 ]; then node corpora/float-mix/check-adaptive-prefix.mjs; fi
  node corpora/float-mix/scale-chains-input.mjs "$out"
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in $profiles; do
      source=corpora/float-mix/scale-chains.ts
      tile=0
      scale=0
      set -- --enable simd --transform ./transform
      case "$profile" in
        plain) set -- --enable simd ;;
        hand) source=corpora/float-mix/scale-chains-hand.ts; set -- --enable simd ;;
        tile*) tile=${profile#tile} ;;
        probe8|adaptive8) tile=$profile ;;
        control) set -- --disable simd --transform ./transform ;;
        word) scale=sample; set -- --disable simd --transform ./transform ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_FLOAT_SCALE="$tile" \
        AS_SIMD_WORD_FLOAT_STREAM=4 AS_SIMD_WORD_FLOAT_SCALE_CHAINS=1 AS_SIMD_WORD_FLOAT_SCALE="$scale" \
        "$asc" "$source" --config none -O3 --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      case "$profile" in
        tile*|probe8|adaptive8) test "$(rg -c 'loop .*as-simd-native-float-scale' "$dir/$profile.wat")" -eq 4 ;;
        control|word) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
      esac
    done
    if [ "$adaptive" = 0 ] && cmp -s "$dir/control.wasm" "$dir/word.wasm"; then
      echo "No SIMD-free scale chain was fused for $arch/$engine." >&2
      exit 1
    fi
    node corpora/float-mix/check-scale-chains.mjs "$dir" $profiles
  done
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi

if [ "$action" = verify-default ]; then
  unset AS_SIMD_NATIVE_FLOAT_SCALE AS_SIMD_WORD_FLOAT_STREAM AS_SIMD_WORD_FLOAT_SCALE AS_SIMD_WORD_FLOAT_SCALE_CHAINS
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    for profile in native word; do
      if [ "$profile" = word ]; then feature=--disable; else feature=--enable; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/float-mix/scale-chains.ts \
        --config none -O3 --exportRuntime "$feature" simd --transform ./transform -o "$dir/default-$profile.wasm"
    done
    wasm-tools validate --features all,-simd,-relaxed-simd "$dir/default-word.wasm"
    if [ "$arch" = arm64 ]; then
      AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_FLOAT_SCALE_CHAINS=0 \
        node_modules/.bin/asc corpora/float-mix/scale-chains.ts --config none -O3 --exportRuntime \
        --disable simd --transform ./transform -o "$dir/prior-word.wasm"
    fi
    node corpora/float-mix/check-scale-chains.mjs "$dir" plain default-native default-word
    node --input-type=module - "$dir" "$arch" "$engine" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, arch, engine] = process.argv.slice(2);
const modules = new Map();
function body(profile, name) {
  if (!modules.has(profile)) modules.set(profile, b.readBinary(readFileSync(`${dir}/${profile}.wasm`)));
  const m = modules.get(profile);
  const exp = b.getExportInfo(m.getExport(name));
  return b.emitText(b.getFunctionInfo(m.getFunction(exp.value)).body)
    .replace(/__as_simd_wordsFloatStream\d+(?:\$\d+)?/g, "__as_simd_wordsFloatStream");
}
for (const name of ["audioCalibration", "temporaryAttenuation", "invertedEnvelope", "scientificGain"]) {
  const f64 = name === "invertedEnvelope" || name === "scientificGain";
  const native = f64 && arch === "x64" ? "adaptive8" : f64 && engine === "jsc" ? "tile8" : "native-control";
  assert.equal(body("default-native", name), body(native, name), `${arch}/${engine}/${name}`);
  if (arch === "arm64")
    assert.equal(body("default-word", name), body(f64 ? "prior-word" : "word", name), `${arch}/${engine}/${name} packed words`);
}
modules.forEach(module => module.dispose());
console.log(`${arch}/${engine}: default gain chains match the measured function bodies.`);
NODE
  done
  exit
fi

test "$action" = measure
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
fixtures="normal mixed wide"
suite=float-formats-scale-chains
comparisons="$profiles"
if [ "$adaptive" = 1 ]; then
  fixtures="$fixtures segments"
  suite=float-formats-adaptive-scale-chains
  comparisons="$comparisons adaptive8-plain"
fi
for fixture in $fixtures; do
  input="$out/$fixture.bin"
  sizes="65536 1048576"
  if [ "$fixture" = wide ]; then sizes=1048576; fi
  if [ "$adaptive" = 1 ] && { [ "$fixture" = normal ] || [ "$fixture" = wide ]; }; then sizes="1024 $sizes"; fi
  for size in $sizes; do
    for order in forward reverse; do
      for engine in v8 jsc; do
        program=node
        if [ "$engine" = jsc ]; then program=${AS_SIMD_BUN:-bun}; fi
        dir="$out/$engine"
        for profile in $comparisons; do
          baseline=plain
          candidate=$profile
          case "$profile" in
            plain) continue ;;
            word) baseline=control ;;
            probe8|adaptive8) baseline=native-control ;;
            adaptive8-plain) candidate=adaptive8 ;;
          esac
          if [ "$order" = forward ]; then set -- "$baseline" "$candidate"; else set -- "$candidate" "$baseline"; fi
          "$program" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
            > "$out/results/$engine-$fixture-$size-$profile-$order.jsonl"
        done
      done
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/runner/wago" "$out/wago" "$input" "$order" "$revision" "$suite" \
        > "$out/results/wago-$fixture-$size-$order.jsonl"
    done
  done
done
