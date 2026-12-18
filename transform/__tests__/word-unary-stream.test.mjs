import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "build/word-unary-stream-tests";
mkdirSync(out, { recursive: true });
const operations = {
  abs32: "i32x4.abs(v128.load(src))",
  largeBias: "i8x16.add_sat_u(i8x16.splat(-1), v128.load(src))",
  lowerBrightness: "i16x8.sub_sat_u(v128.load(src), i16x8.splat(-32768))",
  unsignedBelow: "i16x8.lt_u(v128.load(src), i16x8.splat(-1))",
  unsignedAtMost: "i16x8.le_u(v128.load(src), i16x8.splat(257))",
  signedAbove: "i32x4.gt_s(v128.load(src), i32x4.splat(-10000000))",
  signedAtLeast: "i8x16.ge_s(v128.load(src), i8x16.splat(-1))",
  boundFirst: "i8x16.lt_u(i8x16.splat(99), v128.load(src))",
};
const source = `${out}/input.ts`;
const floatOperations = {
  gainBias: "f32x4.add(f32x4.mul(v128.load(src), f32x4.splat(1.0000001192092896)), f32x4.splat(-1.0))",
  reciprocal: "f32x4.div(f32x4.splat(2.0), v128.load(src))",
  zeroGain: "f64x2.mul(v128.load(src), f64x2.splat(-0.0))",
  negativeMagnitude32: "f32x4.neg(f32x4.abs(v128.load(src)))",
  negativeMagnitude64: "f64x2.neg(f64x2.abs(v128.load(src)))",
  rectifiedGain: "f32x4.abs(f32x4.mul(v128.load(src), f32x4.splat(2.0)))",
};
writeFileSync(source, Object.entries({ ...operations, ...floatOperations }).map(([name, value]) => `
  export function ${name}(dst: usize, src: usize, unused: usize, blocks: u32): void {
    while (blocks--) {
      v128.store(dst, ${value});
      dst += 16;
      src += 16;
    }
  }
`).join("\n"));
const flags = [source, "--config", "none", "--runtime", "stub", "--exportRuntime", "-O3"];
const baseline = `${out}/plain.wasm`;
const candidate = `${out}/words.wasm`;
const wat = `${out}/words.wat`;
execFileSync("node_modules/.bin/asc", [...flags, "--enable", "simd", "-o", baseline]);
execFileSync("node_modules/.bin/asc", [...flags, "--disable", "simd", "--transform", "./transform",
  "-o", candidate, "-t", wat], {
  env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_WORD_UNARY_STREAM: "4",
    AS_SIMD_WORD_FLOAT_STREAM: "4" },
});
const text = readFileSync(wat, "utf8");
const loops = kind => text.match(new RegExp(`^ *(?:block .*${kind}Stream\\d+\\||\\(func .*${kind}Stream\\d+ \\(param)`, "gm"));
assert.equal(loops("Unary")?.length, Object.keys(operations).length);
assert.equal(loops("Float")?.length, Object.keys(floatOperations).length);
assert.match(text, /i64\.const -9223372036854775808\s+i64\.or/);
for (const test of ["corpora/check.mjs", "corpora/stream-order/traps.mjs"]) {
  execFileSync(process.execPath, [test, baseline, candidate], { stdio: "inherit" });
}

const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(candidate), {
  env: { abort() { throw Error("AssemblyScript abort"); } },
});
const address = api.memory.grow(1) * 65536 + 1;
const memory = new DataView(api.memory.buffer);
const values = [0, -0, Infinity, -Infinity, NaN, 2 ** -149, -(2 ** -149), 1 - 2 ** -23, 1, 3.4028234663852886e38];
for (const [fn, bytes, expected] of [
  ["gainBias", 4, x => Math.fround(Math.fround(x * (1 + 2 ** -23)) - 1)],
  ["reciprocal", 4, x => Math.fround(2 / x)],
  ["zeroGain", 8, x => x * -0],
]) {
  const set = bytes === 4 ? "setFloat32" : "setFloat64";
  const get = bytes === 4 ? "getFloat32" : "getFloat64";
  const lanes = 32 * 16 / bytes;
  for (let i = 0; i < lanes; ++i) memory[set](address + i * bytes, values[i % values.length], true);
  const dst = address + 1024;
  api[fn](dst, address, 0, 32);
  for (let i = 0; i < lanes; ++i)
    assert.equal(memory[get](dst + i * bytes, true), expected(memory[get](address + i * bytes, true)));
}

const signal = `${out}/signal.wasm`;
const signalWat = `${out}/signal.wat`;
for (const mode of ["direct", "words", "serial"]) {
  execFileSync("node_modules/.bin/asc", ["corpora/float-formats/signal.ts", ...flags.slice(1), "--disable", "simd",
    "--transform", "./transform", "-o", signal, "-t", signalWat], {
    env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_WORD_FLOAT_BINARY_STREAM: "4",
      AS_SIMD_WORD_FLOAT_BINARY_MEMORY: mode },
  });
  const loops = readFileSync(signalWat, "utf8").match(/^ *(?:block \S*FloatBinaryStream\d+\S*|\(func \S*FloatBinaryStream\d+ \(param)/gm);
  assert.equal(loops?.length, 3);
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(signal), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(1) * 65536 + 1;
  const bound = src + 1024;
  const dst = bound + 1024;
  const data = new DataView(api.memory.buffer);
  const codes = [0, 0x80000000, 0x7f800001, 0xffc12345, 0x7f800000, 0xff800000, 1, 0x80000001, 0x3f800000];
  const count = 21; // Full unrolled groups and a one-vector tail.
  const expected = [];
  for (let i = 0; i < count * 4; ++i) {
    const left = src + 4 * i;
    const right = bound + 4 * i;
    data.setUint32(left, codes[i % codes.length], true);
    data.setUint32(right, codes[Math.floor(i / codes.length) % codes.length], true);
    const a = data.getFloat32(left, true);
    const b = data.getFloat32(right, true);
    const lower = a < 0 ? 0 : a;
    expected.push(b < lower ? data.getUint32(right, true) : a < 0 ? 0 : data.getUint32(left, true));
  }
  api.pseudoClamp32(dst, src, bound, count);
  for (const [i, want] of expected.entries()) {
    assert.equal(data.getUint32(dst + 4 * i, true), want, `${mode} pseudo-clamp lane ${i}`);
  }
}
