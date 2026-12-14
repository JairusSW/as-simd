import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/float-lanes-tests";
mkdirSync(dir, { recursive: true });
const path = `${dir}/input.ts`;
writeFileSync(path, `
import { v128_swar } from "../../assembly/v128/fallback";
export { quantizeEnvelope32, gridOverlap64, pseudoClamp32 } from "../../corpora/float-formats/signal";

export function scratch(): u64 { return v128_swar.take_hi(); }

@inline function mixVector(x: v128, y: v128): v128 {
  const sum = f32x4.add(x, f32x4.splat(-0.375));
  const adjusted = f32x4.div(f32x4.mul(sum, y), f32x4.splat(0.625));
  return f32x4.sub(adjusted, sum);
}

export function mix32(dst: usize, a: usize, b: usize): void {
  v128.store(dst, mixVector(v128.load(a), v128.load(b)));
}

export function mix64(dst: usize, a: usize, b: usize): void {
  v128.store(dst, v128.add<f64>(
    v128.div<f64>(v128.mul<f64>(v128.load(a), v128.load(b)), v128.splat<f64>(-2.25)),
    v128.splat<f64>(0.0),
  ));
}

export function pseudoExtrema(dst: usize, a: usize, b: usize): void {
  const x = v128.load(a), y = v128.load(b);
  v128.store(dst, f32x4.pmin(x, y));
  v128.store(dst + 16, f32x4.pmax(x, y));
  v128.store(dst + 32, f64x2.pmin(x, y));
  v128.store(dst + 48, f64x2.pmax(x, y));
}

export function trap(dst: usize, a: usize, b: usize): void {
  v128.store(dst, f32x4.mul(f32x4.add(v128.load(a), f32x4.splat(0.5)), v128.load(b)));
}

export function trapAfterRoot(dst: usize, a: usize, b: usize): void {
  v128.store(dst, f32x4.min(f32x4.sqrt(v128.load(a)), v128.load(b)));
}
`);

async function build(mode) {
  const wasm = `${dir}/${mode}.wasm`, wat = `${dir}/${mode}.wat`;
  const env = { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8" };
  if (mode === "default") delete env.AS_SIMD_WORD_FLOAT_LANES;
  else env.AS_SIMD_WORD_FLOAT_LANES = mode === "lanes" ? "1" : "0";
  execFileSync("node_modules/.bin/asc", [path, "--config", "none", "-O3", "-o", wasm, "-t", wat,
    ...(mode === "native" ? ["--enable", "simd"] : ["--disable", "simd", "--transform", "./transform"])], {
    env,
  });
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), { env: { abort() { throw Error("abort"); } } });
  const memory = instance.exports.memory;
  const base = memory.grow(1) * 65536;
  return { api: instance.exports, base, wat: readFileSync(wat, "utf8") };
}

const [native, packed, lanes, automatic] = await Promise.all(["native", "packed", "lanes", "default"].map(build));
const body = ({ wat }, name) => new RegExp(`^ \\(func \\$\\S*/${name} [^]*?\\n \\)`, "m").exec(wat)?.[0] ?? "";
const packCount = variant => (body(variant, "mix32").match(/i32\.reinterpret_f32/g) ?? []).length;
assert.ok(packCount(packed) > packCount(lanes));
assert.equal(body(automatic, "mix32"), body(lanes, "mix32"));
assert.equal(body(automatic, "mix64"), body(lanes, "mix64"));
assert.match(body(lanes, "mix32"), /f32\.div/);
assert.match(body(lanes, "mix64"), /f64\.div/);
for (const [name, bits, ops] of [
  ["quantizeEnvelope32", 32, ["abs", "sqrt", "min", "max", "nearest"]],
  ["gridOverlap64", 64, ["ceil", "floor", "neg", "trunc", "max"]],
]) {
  const kept = body(lanes, name);
  for (const op of ops) assert.match(kept, new RegExp(`f${bits}\\.${op}`));
  assert.equal(body(automatic, name), kept);
  const reinterprets = text => (text.match(new RegExp(`[if]${bits}\\.reinterpret_[if]${bits}`, "g")) ?? []).length;
  assert.ok(reinterprets(kept) < reinterprets(body(packed, name)), name);
}
// Pseudo extrema already select the original packed bits.
assert.equal(body(automatic, "pseudoClamp32"), body(packed, "pseudoClamp32"));

const cases = [0, -0, 1, -1, 0.5, -0.5, 1.5, -1.5, 2.5, -2.5,
  Number.MIN_VALUE, 2 ** -149, 2 ** -126, 2 ** 54, Infinity, -Infinity, NaN];
for (const [name, bits, blocks] of [
  ["mix32", 32], ["mix64", 64],
  ["quantizeEnvelope32", 32, 1], ["gridOverlap64", 64, 1], ["pseudoClamp32", 32, 1],
]) {
  const width = bits / 8;
  for (let seed = 0; seed < cases.length ** 2; seed++) {
    for (const offset of [1, 17, 49]) {
      const result = [native, packed, lanes, automatic].map(({ api, base }) => {
        const view = new DataView(api.memory.buffer, base);
        for (let i = 0; i < 32 / width; i++)
          view[`setFloat${bits}`](1 + i * width, cases[(seed * (i + 1) + (seed / cases.length | 0)) % cases.length], true);
        if (blocks === undefined) api[name](base + offset, base + 1, base + 17);
        else api[name](base + offset, base + 1, base + 17, blocks);
        return Array.from({ length: 16 / width }, (_, i) => view[`getFloat${bits}`](offset + i * width, true));
      });
      assert.deepEqual(result[2], result[0], `${name} seed ${seed} offset ${offset}`);
      assert.deepEqual(result[2], result[1]);
      assert.deepEqual(result[3], result[2]);
    }
  }
}

// WebAssembly pseudo extrema return an operand unchanged. Compare integer
// bits so the JS boundary cannot hide a changed NaN payload or signaling bit.
for (const [bits, samples] of [
  [32, [0, 0x80000000, 0x7f800123, 0xffc54321, 0x3f800000, 0xbf800000, 1, 0x7f800000]],
  [64, [0n, 0x8000000000000000n, 0x7ff0000000000123n, 0xfff8000000054321n,
    0x3ff0000000000000n, 0xbff0000000000000n, 1n, 0x7ff0000000000000n]],
]) {
  const width = bits / 8;
  const integer = bits === 32 ? "Uint32" : "BigUint64";
  const output = bits === 32 ? 32 : 64;
  for (const { api, base } of [native, packed, lanes, automatic]) {
    const view = new DataView(api.memory.buffer, base);
    for (let i = 0; i < samples.length; ++i) {
      for (const [j, right] of samples.entries()) {
        for (let lane = 0; lane < 16 / width; ++lane) {
          view[`set${integer}`](lane * width, samples[(i + lane) % samples.length], true);
          view[`set${integer}`](16 + lane * width, right, true);
        }
        api.pseudoExtrema(base + 32, base, base + 16);
        for (let offset = 0; offset < 16; offset += width) {
          const a = view[`getFloat${bits}`](offset, true);
          const b = view[`getFloat${bits}`](16 + offset, true);
          const firstCode = view[`get${integer}`](offset, true);
          const min = view[`get${integer}`](output + offset, true);
          const max = view[`get${integer}`](output + 16 + offset, true);
          assert.equal(min, b < a ? right : firstCode, `f${bits}.pmin ${i},${j},${offset}`);
          assert.equal(max, a < b ? right : firstCode, `f${bits}.pmax ${i},${j},${offset}`);
        }
      }
    }
  }
}

for (const { api, base } of [packed, lanes, automatic]) {
  const view = new DataView(api.memory.buffer, base);
  for (const [i, sample] of [0.25, 0.5, 1, 2, 2, 2, 2, 2].entries()) view.setFloat32(i * 4, sample, true);
  const invalid = api.memory.buffer.byteLength - 8;
  assert.throws(() => api.trap(base + 32, base, invalid), WebAssembly.RuntimeError);
  assert.equal(BigInt.asUintN(64, api.scratch()), 0x402000003fc00000n);
  view.setBigUint64(invalid - base, 0x123456789abcdn, true);
  assert.throws(() => api.trap(invalid, base, base + 16), WebAssembly.RuntimeError);
  assert.equal(view.getBigUint64(invalid - base, true), 0x123456789abcdn);
  assert.equal(BigInt.asUintN(64, api.scratch()), 0x40a0000040400000n);
  view.setFloat32(8, 4, true);
  view.setFloat32(12, 9, true);
  assert.throws(() => api.trapAfterRoot(base + 32, base, invalid), WebAssembly.RuntimeError);
  assert.equal(BigInt.asUintN(64, api.scratch()), 0x4040000040000000n);
}
console.log("Scalar float lanes preserve finite values, signed zeros, NaNs, pseudo-extrema bits, overlap, and scratch on traps.");
