#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

mode=${1:?build or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_LANE_WINDOWS_DIR:-build/three-tap-lanes/$arch}
source=corpora/byte-windows/live-pairs.ts
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
round=4194304

if [ "$mode" = build-jsc-pairs ]; then
  test "$arch" = arm64
  mkdir -p "$out/jsc"
  asc=node_modules/.bin/asc
  "$asc" "$source" --config none --enable simd -O3 --exportRuntime -o "$out/jsc/plain.wasm"
  for profile in current jsc-pairs jsc-selected; do
    (
      unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS AS_SIMD_NATIVE_LANE_WINDOWS
      case "$profile" in
        current) export AS_SIMD_NATIVE_LANE_WINDOWS=0 ;;
        jsc-pairs) export AS_SIMD_NATIVE_LANE_WINDOWS=pairs-jsc ;;
      esac
      AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=jsc \
        "$asc" "$source" --config none --enable simd -O3 --exportRuntime --transform ./transform \
        -o "$out/jsc/$profile.wasm" -t "$out/jsc/$profile.wat"
    )
  done
  cmp "$out/jsc/jsc-pairs.wasm" "$out/jsc/jsc-selected.wasm"
  node corpora/byte-windows/check-native.mjs --bounded "$out/jsc/plain.wasm" \
    "$out/jsc/current.wasm" "$out/jsc/jsc-pairs.wasm"
  node --input-type=module - "$out/jsc" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const dir = process.argv[2];
const modules = ["current", "jsc-pairs"].map(name => b.readBinary(readFileSync(`${dir}/${name}.wasm`)));
function body(m, name) {
  const exp = b.getExportInfo(m.getExport(name));
  return b.emitText(b.getFunctionInfo(m.getFunction(exp.value)).body);
}
assert.equal(body(modules[0], "byte"), body(modules[1], "byte"));
for (const name of ["pcm", "depth"]) {
  const prior = body(modules[0], name), paired = body(modules[1], name);
  assert.notEqual(paired, prior);
  assert.match(paired, /\(i32\.le_u\s+\(i32\.sub\s+\(local\.get \$2\)\s+\(i32\.const 4096\)\s+\)\s+\(i32\.const 4096\)/);
  assert.ok(paired.includes("i8x16.shuffle"));
}
modules.forEach(m => m.dispose());
NODE
  exit
fi

if [ "$mode" = measure-jsc-pairs ]; then
  test "$arch" = arm64
  input=${3:?input file}
  mkdir -p "$out/results"
  for size in 4096 32768 65536 131072 262144 1048576; do
    for order in forward reverse; do
      for control in plain current; do
        set -- "$out/jsc/$control.wasm" "$out/jsc/jsc-pairs.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "${AS_SIMD_BUN:-bun}" corpora/applications/run.mjs "$@" "$input" "$size" "$round" \
          > "$out/results/jsc-$control-$order-$size.jsonl"
      done
    done
  done
  exit
fi

if [ "$mode" = build ]; then
  mkdir -p "$out"
  asc=node_modules/.bin/asc
  "$asc" "$source" --config none --enable simd -O3 --exportRuntime -o "$out/plain.wasm"
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for schedule in current pairs4 roll-lanes-stream4-index selected; do
      (
        unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS AS_SIMD_NATIVE_LANE_WINDOWS
        case "$schedule" in
          current) export AS_SIMD_NATIVE_LANE_WINDOWS=0 ;;
          selected) ;;
          *) export AS_SIMD_NATIVE_WINDOWS="$schedule" AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=64 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "$source" \
          --config none --enable simd -O3 --exportRuntime --transform ./transform \
          -o "$dir/$schedule.wasm" -t "$dir/$schedule.wat"
      )
    done
    # Byte, signed halfword, and unsigned word loops must all acquire a window body.
    test "$(rg -c 'loop .*as-simd-native-windows' "$dir/roll-lanes-stream4-index.wat")" -eq 3
    node corpora/byte-windows/check-native.mjs --large "$out/plain.wasm" "$dir/current.wasm" \
      "$dir/pairs4.wasm" "$dir/roll-lanes-stream4-index.wasm" "$dir/selected.wasm"
    node --input-type=module - "$arch" "$engine" "$dir" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [arch, engine, dir] = process.argv.slice(2);
const modules = ["current", "roll-lanes-stream4-index", "selected"].map(name =>
  b.readBinary(readFileSync(`${dir}/${name}.wasm`)));
const capture = (m, name) => {
  const exp = b.getExportInfo(m.getExport(name));
  return b.emitText(b.getFunctionInfo(m.getFunction(exp.value)).body);
};
const enabled = arch === "arm64" && (engine === "v8" || engine === "wago");
for (const name of ["byte", "pcm", "depth"]) {
  const [previous, rolling, selected] = modules.map(m => capture(m, name));
  if (enabled && name !== "byte") {
    const measuredGuard = /\(i32\.ge_u\s+\(local\.get \$2\)\s+\(i32\.const 64\)/;
    assert.match(rolling, measuredGuard);
    assert.equal(selected, rolling.replace(measuredGuard, match => match.replace("const 64", "const 4096")),
      `${engine}/${name}, apart from the large-span cutoff`);
  } else if (arch !== "arm64" || engine !== "jsc" || name === "byte") {
    assert.equal(selected, previous, `${engine}/${name}`);
  }
}
modules.forEach(m => m.dispose());
NODE
    plain=$(cd "$out" && pwd)/plain.wasm
    ln -sf "$plain" "$dir/plain.wasm"
  done
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/byte-windows/wago.go "$revision"
  exit
fi

test "$mode" = measure
input=${3:?input file}
mkdir -p "$out/results"
for size in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      program=node
      if [ "$engine" = jsc ]; then program=${AS_SIMD_BUN:-bun}; fi
      for control in plain current pairs4; do
        set -- "$out/$engine/$control.wasm" "$out/$engine/roll-lanes-stream4-index.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$program" corpora/applications/run.mjs "$@" "$input" "$size" "$round" \
          > "$out/results/$engine-$control-$order-$size.jsonl"
      done
    done
    AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$round" AS_SIMD_WINDOW_SUITE=three-tap-lanes \
      "$out/runner/wago" "$out/wago" "$input" "$order" "$revision" plain current pairs4 roll-lanes-stream4-index \
      > "$out/results/wago-$order-$size.jsonl"
  done
done
