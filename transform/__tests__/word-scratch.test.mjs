import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import binaryen from "assemblyscript/binaryen";
import { localizeWordScratch, privatizeWordScratch } from "../lib/word-scratch.js";
import { foldScalarRotations } from "../lib/swar.js";

const rotateModule = binaryen.parseText(`(module
  (memory (export "memory") 1)
  (func (export "rotate32") (param i32) (result i32)
    (i32.xor (i32.shr_u (local.get 0) (i32.const 40))
      (i32.shl (local.get 0) (i32.const 24))))
  (func (export "rotateLoad") (param i32) (result i64) (local i64)
    (i64.add
      (i64.or (i64.shl (local.tee 1 (i64.load (local.get 0))) (i64.const 31))
        (i64.shr_u (local.get 1) (i64.const 33)))
      (local.get 1)))
  (func (export "differentValues") (param i64 i64) (result i64)
    (i64.or (i64.shl (local.get 0) (i64.const 31))
      (i64.shr_u (local.get 1) (i64.const 33))))
  (func (export "arithmeticRight") (param i64) (result i64)
    (i64.or (i64.shl (local.get 0) (i64.const 31))
      (i64.shr_s (local.get 0) (i64.const 33))))
  (func (export "zeroDistance") (param i64) (result i64)
    (i64.xor (i64.shl (local.get 0) (i64.const 64))
      (i64.shr_u (local.get 0) (i64.const 0)))))`);
const rotateOriginal = rotateModule.emitBinary();
assert.equal(foldScalarRotations(rotateModule), 2);
assert.equal(foldScalarRotations(rotateModule), 0);
assert.equal(rotateModule.validate(), 1);
for (const code of [rotateOriginal, rotateModule.emitBinary()]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(code);
  const bits = 0xdeadbeef12345678n;
  new DataView(api.memory.buffer).setBigUint64(3, bits, true);
  assert.equal(api.rotate32(0x01020304), 0x04010203);
  assert.equal(api.rotateLoad(3), BigInt.asIntN(64, ((bits << 31n) | (bits >> 33n)) + bits));
  assert.throws(() => api.rotateLoad(65529), WebAssembly.RuntimeError);
  assert.equal(api.differentValues(2n, bits), (2n << 31n) | (bits >> 33n));
  assert.equal(api.arithmeticRight(bits), BigInt.asIntN(64, ((bits << 31n) | (BigInt.asIntN(64, bits) >> 33n))));
  assert.equal(api.zeroDistance(bits), 0n);
}
rotateModule.dispose();

const wasm = binaryen.parseText(`(module
  (import "env" "observe" (func $observe (result i64)))
  (memory 1)
  (global $word (mut i64) (i64.const 0))
  (global $exported (export "exported") (mut i64) (i64.const 0))
  (func (export "peek") (result i64) (global.get $word))
  (func (export "arithmetic") (param i64) (result i64)
    (global.set $word (local.get 0))
    (global.set $word (i64.add (global.get $word) (i64.const 4)))
    (global.get $word))
  (func (export "acrossCall") (result i64) (local i64)
    (global.set $word (i64.const 7))
    (local.set 0 (call $observe))
    (global.set $word (i64.const 8))
    (local.get 0))
  (func (export "acrossTrap") (param i32)
    (global.set $word (i64.const 10))
    (global.set $word (i64.load (local.get 0))))
  (func (export "acrossDiv") (param i64)
    (global.set $word (i64.const 20))
    (global.set $word (i64.div_u (i64.const 8) (local.get 0))))
  (func (export "acrossBranch") (param i32)
    (global.set $word (i64.const 31))
    (block $exit
      (br_if $exit (local.get 0))
      (global.set $word (i64.const 32))))
  (func (export "writeExport") (param i64)
    (global.set $exported (local.get 0))
    (global.set $exported (global.get $exported))))`);
wasm.setFeatures(wasm.getFeatures() | binaryen.Features.MutableGlobals);
const original = wasm.emitBinary();
assert.equal(localizeWordScratch(wasm), 2);
assert.equal(wasm.validate(), 1);
for (const candidate of [original, wasm.emitBinary()]) {
  let api;
  const { instance } = await WebAssembly.instantiate(candidate, {
    env: { observe: () => api.peek() },
  });
  api = instance.exports;
  assert.equal(api.arithmetic(42n), 46n);
  assert.equal(api.peek(), 46n);
  assert.equal(api.acrossCall(), 7n);
  assert.equal(api.peek(), 8n);
  assert.throws(() => api.acrossTrap(65529), WebAssembly.RuntimeError);
  assert.equal(api.peek(), 10n);
  assert.throws(() => api.acrossDiv(0n), WebAssembly.RuntimeError);
  assert.equal(api.peek(), 20n);
  api.acrossBranch(1);
  assert.equal(api.peek(), 31n);
  api.acrossBranch(0);
  assert.equal(api.peek(), 32n);
  api.writeExport(19n);
  assert.equal(api.exported.value, 19n);
}
console.log(
  "Scratch localization preserved calls, traps, branch exits and exported globals.",
);

const floating = binaryen.parseText(`(module
  (global $word (mut i64) (i64.const 0))
  (func (export "peek") (result i64) (global.get $word))
  (func (export "divide") (param $bits i64) (param $d f64) (result i64)
    (global.set $word (local.get $bits))
    (global.set $word (i64.reinterpret_f64 (f64.div (f64.reinterpret_i64 (global.get $word)) (local.get $d))))
    (global.get $word))
  (func (export "truncate") (param $input f64)
    (global.set $word (i64.const 71))
    (global.set $word (i64.trunc_f64_u (local.get $input)))))`);
const beforeFloat = floating.emitBinary();
assert.equal(localizeWordScratch(floating), 0);
assert.equal(localizeWordScratch(floating, true), 2);
assert.equal(floating.validate(), 1);
for (const candidate of [beforeFloat, floating.emitBinary()]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(candidate);
  assert.equal(api.divide(0x4000000000000000n, 2), 0x3ff0000000000000n);
  assert.equal(api.divide(0x4000000000000000n, 0), 0x7ff0000000000000n);
  assert.equal(api.peek(), 0x7ff0000000000000n);
  assert.throws(() => api.truncate(-1), WebAssembly.RuntimeError);
  assert.equal(api.peek(), 71n);
}
console.log("Floating-point scratch localization preserved division by zero and trapping conversions.");

const opts = binaryen.parseText(`(module
  (import "env" "replace" (func $replace))
  (memory 1)
  (global $lib/__as_simd_v128_hi (mut i64) (i64.const 0))
  (global $lib/__as_simd_i16x8_hi (mut i64) (i64.const 0))
  (global $lib/__as_simd_i8x16_hi (mut i64) (i64.const 15))
  (func (export "empty") (nop))
  (func (export "localPair") (param i64) (result i64)
    (global.set $lib/__as_simd_v128_hi (local.get 0))
    (nop)
    (global.set $lib/__as_simd_v128_hi
      (i64.or (global.get $lib/__as_simd_v128_hi) (i64.const 256)))
    (global.get $lib/__as_simd_v128_hi))
  (func (export "write") (param i64)
    (global.set $lib/__as_simd_i16x8_hi (local.get 0)))
  (func (export "afterCall") (result i64)
    (global.set $lib/__as_simd_i16x8_hi (i64.const 7))
    (call $replace)
    (global.get $lib/__as_simd_i16x8_hi))
  (func (export "afterBranch") (param i32) (result i64)
    (if (local.get 0) (then (global.set $lib/__as_simd_i8x16_hi (i64.const 39))))
    (global.get $lib/__as_simd_i8x16_hi)))`);
const before = opts.emitBinary();
assert.equal(privatizeWordScratch(opts), 4);
assert.equal(opts.validate(), 1);
for (const candidate of [before, opts.emitBinary()]) {
  let api;
  const { instance } = await WebAssembly.instantiate(candidate, {
    env: { replace: () => {
      assert.equal(api.localPair(10n), 266n);
      api.write(80n);
    } },
  });
  api = instance.exports;
  assert.equal(api.afterCall(), 80n);
  assert.equal(api.afterBranch(0), 15n);
  assert.equal(api.afterBranch(1), 39n);
  assert.equal(api.afterBranch(0), 39n);
}
console.log("Scratch privatization moved local pairs and preserved reads across calls and branches.");

execFileSync("node_modules/.bin/asc", [
  "corpora/applications/index.ts", "--config", "none", "--disable", "simd",
  "--transform", "./transform", "-O3", "--noEmit",
], {
  env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
    AS_SIMD_OPTIMIZE: "1", AS_SIMD_WORD_SCRATCH: "private", AS_SIMD_INLINE_WORDS: "1",
    AS_SIMD_WORD_BYTE_COUNTS: "direct" },
  stdio: "inherit",
});
console.log("Scratch privatization compiles with already-inline packed-count helpers.");
