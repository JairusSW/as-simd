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

export function mixOffset(dst: usize, a: usize, b: usize): void {
  v128.store(dst, f32x4.add(f32x4.sqrt(v128.load(a, 3)), v128.load(b, 5)), 7);
}

export function gain32(dst: usize, a: usize, b: usize): void {
  v128.store(dst, f32x4.mul(v128.load(a), f32x4.splat(0.75)));
}

export function narrowRawUnsigned(dst: usize, a: usize, b: usize): void {
  v128.store(dst, i16x8.narrow_i32x4_u(
    i32x4.trunc_sat_f32x4_u(v128.load(a)),
    i32x4.trunc_sat_f32x4_u(v128.load(b)),
  ));
}

export function bias64(dst: usize, a: usize, b: usize): void {
  v128.store(dst, v128.add<f64>(v128.load(a), v128.splat<f64>(1.25)));
}

export function pseudoExtrema(dst: usize, a: usize, b: usize): void {
  const x = v128.load(a), y = v128.load(b);
  v128.store(dst, f32x4.pmin(x, y));
  v128.store(dst + 16, f32x4.pmax(x, y));
  v128.store(dst + 32, f64x2.pmin(x, y));
  v128.store(dst + 48, f64x2.pmax(x, y));
}

@inline function mixedLaneTypes(x: v128): v128 {
  const negated = f32x4.neg(x);
  return v128.xor(negated, f64x2.abs(x));
}

export function mixedTypes(dst: usize, a: usize): void {
  v128.store(dst, mixedLaneTypes(v128.load(a)));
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
  delete env.AS_SIMD_WORD_FLOAT_MEMORY;
  const profile = mode.startsWith("profile-");
  if (profile) env.AS_SIMD_ENGINE = mode.slice("profile-".length);
  if (profile || mode === "default" || mode === "direct-auto") delete env.AS_SIMD_WORD_FLOAT_LANES;
  else env.AS_SIMD_WORD_FLOAT_LANES = mode === "lanes" ? "1" : "0";
  if (["direct-store", "direct-memory", "observable"].includes(mode)) {
    env.AS_SIMD_WORD_FLOAT_LANES = "1";
    env.AS_SIMD_WORD_FLOAT_MEMORY = mode === "direct-store" ? "store" : "direct";
  }
  if (mode === "direct-auto") env.AS_SIMD_WORD_FLOAT_MEMORY = "direct";
  const input = profile || mode.startsWith("direct-") ? `${dir}/private.ts` : path;
  execFileSync("node_modules/.bin/asc", [input, "--config", "none", "-O3", "-o", wasm, "-t", wat,
    ...(mode === "native" ? ["--enable", "simd"] : ["--disable", "simd", "--transform", "./transform"])], {
    env,
  });
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), { env: { abort() { throw Error("abort"); } } });
  const memory = instance.exports.memory;
  const base = memory.grow(1) * 65536;
  return { api: instance.exports, base, wat: readFileSync(wat, "utf8") };
}

writeFileSync(`${dir}/private.ts`, readFileSync(path, "utf8").replace(/^.*\btake_hi\(\).*\n/m, ""));
const [native, packed, lanes, automatic, directStore, directMemory, directAuto, observable] = await Promise.all(
  ["native", "packed", "lanes", "default", "direct-store", "direct-memory", "direct-auto", "observable"].map(build));
const [profileV8, profileJsc, profileWago] = await Promise.all(["profile-v8", "profile-jsc", "profile-wago"].map(build));
const body = ({ wat }, name) => new RegExp(`^ \\(func \\$\\S*/${name} [^]*?\\n \\)`, "m").exec(wat)?.[0] ?? "";
const packCount = variant => (body(variant, "mix32").match(/i32\.reinterpret_f32/g) ?? []).length;
assert.ok(packCount(packed) > packCount(lanes));
assert.equal(body(automatic, "mix32"), body(lanes, "mix32"));
assert.equal(body(automatic, "mix64"), body(lanes, "mix64"));
assert.match(body(profileV8, "quantizeEnvelope32"), /f32\.store/);
assert.doesNotMatch(body(profileV8, "quantizeEnvelope32"), /f32\.load/);
assert.match(body(profileWago, "quantizeEnvelope32"), /f32\.load/);
assert.doesNotMatch(body(profileJsc, "quantizeEnvelope32"), /f32\.(?:load|store)/);
for (const profile of [profileV8, profileJsc, profileWago]) {
  assert.match(body(profile, "gridOverlap64"), /f64\.load/);
  assert.match(body(profile, "gridOverlap64"), /f64\.store/);
  assert.doesNotMatch(body(profile, "gain32"), /f32\.(?:load|store)/);
}
assert.match(body(lanes, "mix32"), /f32\.div/);
assert.match(body(lanes, "mix64"), /f64\.div/);
for (const [name, bits] of [["mix32", 32], ["mix64", 64]]) {
  assert.match(body(directStore, name), new RegExp(`f${bits}\\.store`));
  assert.match(body(directMemory, name), new RegExp(`f${bits}\\.load`));
  assert.doesNotMatch(body(directMemory, name), /i64\.(?:load|store)|reinterpret/);
  assert.equal(body(observable, name), body(lanes, name));
}
assert.match(body(directMemory, "mixOffset"), /f32\.load offset=3/);
assert.match(body(directMemory, "mixOffset"), /f32\.load offset=5/);
assert.match(body(directMemory, "mixOffset"), /f32\.store offset=19[\s\S]*f32\.store offset=7/);
for (const [name, bits] of [["gain32", 32], ["bias64", 64]]) {
  const code = body(directAuto, name);
  assert.match(code, new RegExp(`f${bits}\\.load`));
  assert.match(code, new RegExp(`f${bits}\\.store`));
  assert.doesNotMatch(code, /reinterpret|i64\.(?:load|store)/);
}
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
  ["mix32", 32], ["mix64", 64], ["gain32", 32], ["bias64", 64],
  ["quantizeEnvelope32", 32, 1], ["gridOverlap64", 64, 1], ["pseudoClamp32", 32, 1],
]) {
  const width = bits / 8;
  for (let seed = 0; seed < cases.length ** 2; seed++) {
    for (const offset of [1, 17, 49]) {
      const result = [native, packed, lanes, automatic, directStore, directMemory, directAuto,
        profileV8, profileJsc, profileWago].map(({ api, base }) => {
        const view = new DataView(api.memory.buffer, base);
        for (let i = 0; i < 32 / width; i++)
          view[`setFloat${bits}`](1 + i * width, cases[(seed * (i + 1) + (seed / cases.length | 0)) % cases.length], true);
        if (blocks === undefined) api[name](base + offset, base + 1, base + 17);
        else api[name](base + offset, base + 1, base + 17, blocks);
        return Array.from({ length: 16 / width }, (_, i) => view[`getFloat${bits}`](offset + i * width, true));
      });
      assert.deepEqual(result[2], result[0], `${name} seed ${seed} offset ${offset}`);
      assert.deepEqual(result[2], result[1]);
      for (const variant of result.slice(3)) assert.deepEqual(variant, result[2]);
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

for (const { api, base } of [packed, lanes, automatic, observable]) {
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
for (const variant of [directStore, directMemory, profileV8, profileJsc, profileWago]) {
  const { api, base } = variant;
  const data = new Uint8Array(api.memory.buffer);
  const end = data.length;
  const selected = [["mix64", 0, 0, 0]];
  if (variant !== profileJsc) selected.push(["mix32", 0, 0, 0]);
  if (variant === directStore || variant === directMemory) selected.push(["mixOffset", 3, 5, 7]);
  for (const [name, aOffset, bOffset, dstOffset] of selected) {
    if (name === "mixOffset") {
      const view = new DataView(data.buffer);
      for (let lane = 0; lane < 4; lane++) {
        view.setFloat32(base + aOffset + 4 * lane, lane ** 2, true);
        view.setFloat32(base + 32 + bOffset + 4 * lane, 2 * lane, true);
      }
      api[name](base + 64, base, base + 32);
      assert.deepEqual(Array.from({ length: 4 }, (_, lane) => view.getFloat32(base + 64 + dstOffset + 4 * lane, true)),
        [0, 3, 6, 9]);
      // Each nonzero offset would wrap to address zero in a wasm32 add.
      const prefix = data.slice(0, 16);
      const dst = base + 64 + dstOffset;
      const before = data.slice(dst, dst + 16);
      assert.throws(() => api[name](-dstOffset, base, base + 32), WebAssembly.RuntimeError);
      assert.throws(() => api[name](base + 64, -aOffset, base + 32), WebAssembly.RuntimeError);
      assert.throws(() => api[name](base + 64, base, -bOffset), WebAssembly.RuntimeError);
      assert.deepEqual(data.slice(0, 16), prefix);
      assert.deepEqual(data.slice(dst, dst + 16), before);
    }
    for (let missing = 1; missing < 16; missing++) {
      data.fill(0x6a, end - 32);
      assert.throws(() => api[name](end - 16 - dstOffset + missing, base, base + 32), WebAssembly.RuntimeError);
      assert.deepEqual(data.slice(end - 32), new Uint8Array(32).fill(0x6a));
      data.fill(0x64, base, base + 96);
      assert.throws(() => api[name](base + 64, base, end - 16 - bOffset + missing), WebAssembly.RuntimeError);
      const dst = base + 64 + dstOffset;
      assert.deepEqual(data.slice(dst, dst + 16), new Uint8Array(16).fill(0x64));
    }
  }
}
for (const bytes of [
  [0x80000000, 0xff800123, 0x7f812345, 0x00000001],
  [0xdeadbeef, 0x3f800000, 0xffc54321, 0x80000000],
]) {
  const values = [native, lanes, directStore, directMemory, profileV8, profileJsc, profileWago].map(({ api, base }) => {
    const view = new DataView(api.memory.buffer, base);
    bytes.forEach((value, lane) => view.setUint32(1 + lane * 4, value, true));
    api.mixedTypes(base + 2, base + 1);
    return Array.from({ length: 4 }, (_, lane) => view.getUint32(2 + lane * 4, true));
  });
  for (const value of values.slice(1)) assert.deepEqual(value, values[0]);
}
for (const { api, base } of [native, profileV8, profileJsc, profileWago]) {
  const view = new DataView(api.memory.buffer, base);
  [NaN, -Infinity, -1, 65536, 2 ** 31 - 128, 2 ** 31, 2 ** 32, Infinity].forEach((value, i) =>
    view.setFloat32(4 * i, value, true));
  api.narrowRawUnsigned(base + 40, base, base + 16);
  // Unsigned narrowing interprets the source's integer bits as signed.
  assert.deepEqual(Array.from({ length: 8 }, (_, i) => view.getUint16(40 + 2 * i, true)),
    [0, 0, 0, 65535, 65535, 0, 0, 0]);
}
console.log("Scalar float lanes preserve finite values, signed zeros, NaNs, pseudo-extrema bits, overlap, and scratch on traps.");
