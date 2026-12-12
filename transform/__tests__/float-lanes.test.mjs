import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/float-lanes-tests";
mkdirSync(dir, { recursive: true });
const path = `${dir}/input.ts`;
writeFileSync(path, `
import { v128_swar } from "../../assembly/v128/fallback";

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

export function trap(dst: usize, a: usize, b: usize): void {
  v128.store(dst, f32x4.mul(f32x4.add(v128.load(a), f32x4.splat(0.5)), v128.load(b)));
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

const cases = [0, -0, 1, -1, Number.MIN_VALUE, 2 ** -149, 2 ** -126, 2 ** 54, Infinity, -Infinity, NaN];
for (const bits of [32, 64]) {
  const name = `mix${bits}`, width = bits / 8;
  for (let seed = 0; seed < cases.length ** 2; seed++) {
    for (const offset of [1, 17, 49]) {
      const result = [native, packed, lanes, automatic].map(({ api, base }) => {
        const view = new DataView(api.memory.buffer, base);
        for (let i = 0; i < 32 / width; i++)
          view[`setFloat${bits}`](1 + i * width, cases[(seed * (i + 1) + (seed / cases.length | 0)) % cases.length], true);
        api[name](base + offset, base + 1, base + 17);
        return Array.from({ length: 16 / width }, (_, i) => view[`getFloat${bits}`](offset + i * width, true));
      });
      assert.deepEqual(result[2], result[0], `${name} seed ${seed} offset ${offset}`);
      assert.deepEqual(result[2], result[1]);
      assert.deepEqual(result[3], result[2]);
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
}
console.log("Scalar float lanes preserve finite values, signed zeros, NaNs, overlap, and scratch on traps.");
