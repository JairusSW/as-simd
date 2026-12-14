import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { fuseLaneMagnitude } from "../lib/lane-magnitude.js";
const x = "(local.get 0)",
  s = "(local.get 1)";
const sub = `(i16x8.sub (v128.xor ${x} ${s}) ${s})`;
const add = `(v128.xor ${s} (i16x8.add ${s} ${x}))`;
const one = "(v128.const i16x8 1 1 1 1 1 1 1 1)";
const zero = "(v128.const i16x8 0 0 0 0 0 0 0 0)";
const cmp = `(i16x8.lt_s ${x} ${zero})`;
const increment = `(i16x8.add (v128.xor ${x} ${s}) (v128.and ${s} ${one}))`;
function check(result, sign, expected) {
  const m = b.parseText(`(module (memory 1) (func $f (param v128) (local v128)
    (local.set 1 ${sign}) ${result}))`);
  const body = b.getFunctionInfo(m.getFunction("f")).body;
  assert.equal(fuseLaneMagnitude(m, body), expected);
  assert.equal(m.emitText().includes("i16x8.abs"), expected);
  m.dispose();
}
const sign = `(i16x8.shr_s ${x} (i32.const 31))`;
for (const expr of [sub, add, increment]) {
  for (const mask of [sign, cmp, `(i16x8.gt_s ${zero} ${x})`])
    check(`(local.set 0 ${expr})`, mask, true);
}
check(`(local.set 0 ${increment.replace(one, zero)})`, cmp, false);
check(`(local.set 0 ${increment})`, cmp.replace("lt_s", "lt_u"), false);
check(`(local.set 0 ${increment})`, cmp.replace(zero, one), false);
for (const bad of [
  sign.replace("31", "14"),
  sign.replace("shr_s", "shr_u"),
  sign.replace("i16x8", "i8x16"),
])
  check(`(local.set 0 ${sub})`, bad, false);
check(
  `(v128.store (block (result i32) (local.set 0 ${s}) (i32.const 0)) ${sub})`,
  sign,
  false,
);

// The second store exposes the sign mask and the return exposes the value
// assigned by the tee. Neither definition can be discarded during fusion.
const m = b.parseText(`(module (memory (export "memory") 1)
  (func $f (export "f") (param i32) (result i32) (local v128 v128)
    (local.set 2 (i16x8.shr_s
      (local.tee 1 (v128.load (local.get 0))) (i32.const 15)))
    (v128.store (i32.const 32) (i16x8.sub
      (v128.xor (local.get 1) (local.get 2)) (local.get 2)))
    (v128.store (i32.const 48) (local.get 2))
    (i16x8.extract_lane_s 0 (local.get 1))))`);
m.setFeatures(b.Features.SIMD128);
const instantiate = () =>
  new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
const original = instantiate();
assert.ok(fuseLaneMagnitude(m, b.getFunctionInfo(m.getFunction("f")).body));
const optimized = instantiate();
m.dispose();
for (const api of [original, optimized]) {
  const words = new Int16Array(api.memory.buffer);
  words.set([-32768, -3, -1, 0, 1, 2, 32000, 32767]);
  assert.equal(api.f(0), -32768);
  assert.deepEqual(
    [...words.slice(16, 24)],
    [-32768, 3, 1, 0, 1, 2, 32000, 32767],
  );
  assert.deepEqual([...words.slice(24, 32)], [-1, -1, -1, 0, 0, 0, 0, 0]);
}

const output = "build/transform-tests/native-magnitude";
mkdirSync(output, { recursive: true });
const fixture = "corpora/word-lane-algebra/native-magnitude.ts";
const kernels = { pcmMagnitude: 16, residualMagnitude: 32, wideMagnitude: 64 };
for (const profile of ["plain", "automatic"]) {
  const out = `${output}/${profile}`;
  const args = [fixture, "--config", "none", "--runtime", "stub", "-O3", "--enable", "simd",
    "--textFile", out + ".wat", "-o", out + ".wasm"];
  if (profile === "automatic") args.push("--transform", "./transform");
  execFileSync("node_modules/.bin/asc", args, { stdio: "inherit", env: {
    ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "wago", AS_SIMD_LANE_MAGNITUDE: "1",
  } });
  const wat = readFileSync(out + ".wat", "utf8");
  const api = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(out + ".wasm"))).exports;
  api.memory.grow(1);
  const memory = new DataView(api.memory.buffer);
  const src = memory.byteLength - 16;
  const dst = src - 64;
  for (const [name, width] of Object.entries(kernels)) {
    const opcode = `i${width}x${128 / width}.abs`;
    assert.equal(wat.includes(opcode), profile === "automatic", name);
    const values = [-(1n << BigInt(width - 1)), -83n, -1n, 0n, 1n, 65n];
    const stride = width / 8;
    const lanes = 16 / stride;
    const put = (ptr, value) => {
      if (width === 64) memory.setBigInt64(ptr, value, true);
      else if (width === 32) memory.setInt32(ptr, Number(value), true);
      else memory.setInt16(ptr, Number(value), true);
    };
    const get = ptr => width === 64 ? memory.getBigUint64(ptr, true) :
      BigInt(width === 32 ? memory.getUint32(ptr, true) : memory.getUint16(ptr, true));
    for (let start = 0; start < values.length; start++) {
      const expected = [];
      for (let lane = 0; lane < lanes; lane++) {
        const value = values[(start + lane) % values.length];
        put(src + lane * stride, value);
        put(dst + lane * stride, 0n);
        expected.push(value < 0n ? -value : value);
      }
      put(dst + 16, 73n);
      assert.throws(() => api[name](dst, src, 0, 2), WebAssembly.RuntimeError, name);
      assert.equal(get(dst + 16), 73n, name);
      assert.deepEqual(expected.map((_, lane) => get(dst + lane * stride)), expected, name);
    }
  }
}
console.log("Native magnitude fusion preserved signed minima and writes before a trapping load.");

const thresholdKernels = {
  byteNonzero: [8, x => x !== 0],
  byteMinimum: [8, x => x === 128],
  signedMinimum: [16, x => x === 32768],
  halfwordNonMinimum: [16, x => x !== 32768],
  pcmClip: [16, x => x > 32766],
  byteInRange: [8, x => x <= 85],
  halfwordInRange: [16, x => x < 16385],
};
for (const [profile, setting, simd, transform] of [
  ["plain", "0", true, false], ["native", "1", true, true], ["native-range", "range", true, true],
  ["portable", "0", false, true], ["word", "1", false, true], ["word-range", "range", false, true],
]) {
  const out = `${output}/threshold-${profile}`;
  const args = ["corpora/word-lane-algebra/magnitude-threshold.ts", "--config", "none", "--runtime", "stub",
    "-O3", simd ? "--enable" : "--disable", "simd", "--textFile", out + ".wat", "-o", out + ".wasm"];
  if (transform) args.push("--transform", "./transform");
  execFileSync("node_modules/.bin/asc", args, { stdio: "inherit", env: {
    ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "wago", AS_SIMD_MAGNITUDE_THRESHOLDS: setting,
  } });
  const wat = readFileSync(out + ".wat", "utf8");
  if (simd) {
    const abs = wat.match(/i(?:8x16|16x8)\.abs/g) ?? [];
    assert.equal(abs.length, profile === "plain" ? 7 : profile === "native" ? 3 : 0, profile);
  }
  if (profile === "word-range") assert.doesNotMatch(wat, /rt\/stub\/offset|V128Fallback/);
  const api = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(out + ".wasm"))).exports;
  api.memory.grow(1);
  let memory = new DataView(api.memory.buffer);
  const src = memory.byteLength - 16;
  const dst = src - 33;
  for (const [name, [width, predicate]] of Object.entries(thresholdKernels)) {
    const stride = width / 8;
    const lanes = 16 / stride;
    const sign = 2 ** (width - 1);
    const put = width === 8 ? "setUint8" : "setUint16";
    const get = width === 8 ? "getUint8" : "getUint16";
    for (let first = 0; first < 2 * sign; first += lanes) {
      // Odd multiplication visits every code with changing signs and
      // parities in adjacent lanes. No packed carry may leak across lanes.
      for (let lane = 0; lane < lanes; lane++) {
        const code = ((first + lane) * 40503) & (2 * sign - 1);
        memory[put](src + lane * stride, code, true);
      }
      api[name](dst, src);
      if (memory.buffer !== api.memory.buffer) memory = new DataView(api.memory.buffer);
      for (let lane = 0; lane < lanes; lane++) {
        const code = memory[get](src + lane * stride, true);
        const magnitude = code < sign ? code : 2 * sign - code;
        const want = predicate(magnitude) ? 2 * sign - 1 : 0;
        const got = memory[get](dst + lane * stride, true);
        if (got !== want) assert.equal(got, want, `${profile} ${name}, input ${code}`);
      }
    }
    memory.setUint8(dst, 42);
    assert.throws(() => api[name](dst, memory.byteLength - 15), WebAssembly.RuntimeError, `${profile} ${name}`);
    assert.equal(memory.getUint8(dst), 42);
  }
}
console.log("Magnitude threshold folds preserve every byte and halfword input in native and packed words.");
