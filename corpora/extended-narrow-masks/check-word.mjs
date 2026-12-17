import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const names = new Map();
const source = [];
const reverse = { lt: "gt", le: "ge", gt: "lt", ge: "le", eq: "eq", ne: "ne" };
for (const bits of [8, 16]) {
  const small = `i${bits}x${128 / bits}`;
  const wide = `i${bits * 2}x${64 / bits}`;
  for (const compare of ["lt_s", "le_s", "gt_s", "ge_s", "lt_u", "le_u", "gt_u", "ge_u", "eq", "ne"]) {
    for (const extension of ["s", "u"]) {
      const name = `gate${names.size}`;
      names.set(name, { bits, pair: true, ordered: compare !== "eq" && compare !== "ne" });
      const other = extension === "s" ? "u" : "s";
      const half = part => `${wide}.${compare}(${wide}.extend_${part}_${small}_${extension}(x),
          ${wide}.extend_${part}_${small}_${other}(y))`;
      source.push(`export function ${name}(dst: usize, a: usize, b: usize, count: u32): void {
        while (count--) {
          const x = v128.load(a), y = v128.load(b);
          v128.store(dst, ${small}.narrow_${wide}_s(${half("low")}, ${half("high")}));
          a += 16; b += 16; dst += 16;
        }
      }`);
      const boundName = `gate${names.size}`;
      names.set(boundName, { bits, pair: false });
      const max = 2 ** bits;
      const bounds = [-max / 2 - 1, -max / 2, -1, 0, 1, max / 2 - 1, max / 2, max - 1, max, -max];
      const lanes = 64 / bits;
      const limits = offset => `${wide}(${Array.from({ length: lanes }, (_, lane) => bounds[(lane + offset) % bounds.length]).join(", ")})`;
      const [predicate, suffix] = compare.split("_");
      const flipped = reverse[predicate] + (suffix ? "_" + suffix : "");
      source.push(`export function ${boundName}(dst: usize, a: usize, unused: usize, count: u32): void {
        while (count--) {
          const x = v128.load(a);
          v128.store(dst, ${small}.narrow_${wide}_s(
            ${wide}.${compare}(${wide}.extend_low_${small}_${extension}(x), ${limits(0)}),
            ${wide}.${flipped}(${limits(lanes)}, ${wide}.extend_high_${small}_${extension}(x))));
          a += 16; dst += 16;
        }
      }`);
      if (bits !== 16 || suffix === "u") continue;
      const floatName = `gate${names.size}`;
      names.set(floatName, { bits, pair: false, floatLimits: true });
      const cast = part => `f32x4.convert_i32x4_${extension}(i32x4.extend_${part}_i16x8_${extension}(x))`;
      const high = extension === "s" ? "f32x4(-0.0, 0.0000001, 32767.0, 40000.5)" : "f32x4.splat(65534.5)";
      source.push(`export function ${floatName}(dst: usize, a: usize, unused: usize, count: u32): void {
        while (count--) {
          const x = v128.load(a);
          v128.store(dst, i16x8.narrow_i32x4_s(
            f32x4.${predicate}(${cast("low")}, f32x4(-32769.5, -2.5, 0.0, 1.00000001)),
            f32x4.${reverse[predicate]}(${high}, ${cast("high")})));
          a += 16; dst += 16;
        }
      }`);
      for (const other of ["s", "u"]) {
        const pairName = `gate${names.size}`;
        names.set(pairName, { bits, pair: true, floatPair: true });
        const rhs = part => `f32x4.convert_i32x4_${other}(i32x4.extend_${part}_i16x8_${other}(y))`;
        source.push(`export function ${pairName}(dst: usize, a: usize, b: usize, count: u32): void {
          while (count--) {
            const x = v128.load(a), y = v128.load(b);
            v128.store(dst, i16x8.narrow_i32x4_s(
              f32x4.${predicate}(${cast("low")}, ${rhs("low")}),
              f32x4.${reverse[predicate]}(${rhs("high")}, ${cast("high")})));
            a += 16; b += 16; dst += 16;
          }
        }`);
      }
    }
  }
}
const unsignedFromSigned = `gate${names.size}`;
names.set(unsignedFromSigned, { bits: 16, pair: false, keepsConversion: true });
source.push(`export function ${unsignedFromSigned}(dst: usize, a: usize, unused: usize, count: u32): void {
  while (count--) {
    const x = v128.load(a);
    v128.store(dst, i16x8.narrow_i32x4_s(
      f32x4.eq(f32x4.convert_i32x4_u(i32x4.extend_low_i16x8_s(x)), f32x4.splat(4294967296.0)),
      f32x4.eq(f32x4.convert_i32x4_u(i32x4.extend_high_i16x8_s(x)), f32x4.splat(4294967296.0))));
    a += 16; dst += 16;
  }
}`);
const roundedPair = `gate${names.size}`;
names.set(roundedPair, { bits: 16, pair: true, keepsConversion: true });
const rounded = (part, input) => `f32x4.convert_i32x4_u(i32x4.extend_${part}_i16x8_s(${input}))`;
source.push(`export function ${roundedPair}(dst: usize, a: usize, b: usize, count: u32): void {
  while (count--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, i16x8.narrow_i32x4_s(
      f32x4.eq(${rounded("low", "x")}, ${rounded("low", "y")}),
      f32x4.eq(${rounded("high", "y")}, ${rounded("high", "x")})));
    a += 16; b += 16; dst += 16;
  }
}`);

mkdirSync("build", { recursive: true });
const root = mkdtempSync("build/packed-word-oracle-");
try {
  writeFileSync(`${root}/input.ts`, source.join("\n"));
  const compile = (variant, mode, enabled, repaired = "0") => {
    const file = `${root}/${variant}.wasm`;
    execFileSync("node_modules/.bin/asc", [
      `${root}/input.ts`, "--config", "none", mode === "swar" ? "--disable" : "--enable", "simd",
      "--initialMemory", "16", "--exportRuntime", "-O3", "-o", file, "-t", `${root}/${variant}.wat`,
      ...(mode !== "simd" ? ["--transform", "./transform"] : []),
    ], {
      stdio: "inherit",
      env: {
        ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "v8",
        AS_SIMD_EXTENDED_NARROW_MASKS: enabled, AS_SIMD_WORD_REPAIRED_COMPARE: repaired,
        AS_SIMD_WORD_PACKED_LIMITS: repaired,
        AS_SIMD_WORD_PACKED_FLOAT_LIMITS: repaired,
        AS_SIMD_WORD_FLOAT_PAIRS: repaired,
        AS_SIMD_NATIVE_FLOAT_PAIRS: mode === "native" ? "1" : "0",
      },
    });
    return file;
  };
  const load = async file => {
    const { instance } = await WebAssembly.instantiate(readFileSync(file), {
      env: { abort() { throw new Error("AssemblyScript abort"); } },
    });
    const api = instance.exports;
    api.__pin(api.__new(16, 1));
    const start = api.memory.grow(4) * 65536;
    return { api, start };
  };
  const plain = await load(compile("plain", "simd", "0"));
  compile("control", "swar", "0");
  const optimized = await load(compile("auto", "swar", "1"));
  const fused = await load(compile("fused", "swar", "1", "1"));
  const native = await load(compile("native", "native", "0"));
  const wat = readFileSync(`${root}/auto.wat`, "utf8");
  const fusedWat = readFileSync(`${root}/fused.wat`, "utf8");
  assert.doesNotMatch(wat, /^\s+(?:v128|[if]\d+x\d+)\./m);
  assert.doesNotMatch(fusedWat, /^\s+(?:v128|[if]\d+x\d+)\./m);
  const bodies = text => {
    const functions = new Map(Array.from(
      text.matchAll(/^ \(func (\$\S+) [^\n]*\n([\s\S]*?)^ \)$/gm),
      ([, name, body]) => [name, body],
    ));
    return new Map(Array.from(text.matchAll(/^ \(export "(gate\d+)" \(func (\$[^)]+)\)\)$/gm), ([, name, target]) => {
      const body = functions.get(target);
      assert.ok(body, target);
      return [name, body.replace(/\bcall (\$\S*\/__as_simd_words\d+)\b/g, (call, helper) => functions.get(helper) ?? call)];
    }));
  };
  const controlBodies = bodies(readFileSync(`${root}/control.wat`, "utf8"));
  const optimizedBodies = bodies(wat);
  const fusedBodies = bodies(fusedWat);
  const nativeBodies = bodies(readFileSync(`${root}/native.wat`, "utf8"));
  assert.equal(controlBodies.size, names.size);
  assert.equal(optimizedBodies.size, names.size);
  assert.equal(fusedBodies.size, names.size);
  const boundaries = [0, 1, 32766, 32767, 32768, 32769, 65534, 65535];
  for (const [name, { bits, pair, ordered, keepsConversion, floatPair, floatLimits }] of names) {
    if (pair && !floatPair && !keepsConversion) assert.notEqual(optimizedBodies.get(name), controlBodies.get(name), `${name} was not rewritten`);
    if (keepsConversion) assert.match(fusedBodies.get(name), /\bf32\.convert_i32_u\b/, name);
    else if (ordered || !pair || floatPair) assert.notEqual(fusedBodies.get(name), optimizedBodies.get(name), `${name} was not fused`);
    else assert.equal(fusedBodies.get(name), optimizedBodies.get(name), name);
    if (floatPair || floatLimits) assert.doesNotMatch(fusedBodies.get(name), /\bf32\.convert_i32_[su]\b/, name);
    if (floatPair) assert.doesNotMatch(nativeBodies.get(name), /\b(?:f32x4\.convert_i32x4_[su]|i16x8\.narrow_i32x4_s)\b/, name);
    if (pair && keepsConversion) assert.match(nativeBodies.get(name), /\bf32x4\.convert_i32x4_u\b/, name);
    const length = bits === 8 ? 65536 : 8192;
    const run = ({ api, start }) => {
      const left = start + 1, right = start + 65536 + 17, destination = start + 131072 + 33;
      const data = new DataView(api.memory.buffer);
      for (let byte = 0; byte < length; byte += bits / 8) {
        if (bits === 8) {
          data.setUint8(left + byte, pair ? byte & 255 : ((byte >>> 4) + byte) & 255);
          data.setUint8(right + byte, byte >>> 8);
        } else {
          const lane = byte / 2;
          const pairs = boundaries.length ** 2;
          const a = lane < pairs ? boundaries[lane % boundaries.length] : Math.imul(lane, 40503);
          const b = lane < pairs ? boundaries[Math.floor(lane / boundaries.length)] : Math.imul(lane, 34211) + 32767;
          data.setUint16(left + byte, a, true);
          data.setUint16(right + byte, b, true);
        }
      }
      api[name](destination, left, right, length / 16);
      const result = new Uint8Array(api.memory.buffer, destination, length).slice();
      const boundary = api.memory.buffer.byteLength - 8;
      assert.throws(() => api[name](destination, boundary, right, 1), WebAssembly.RuntimeError);
      if (pair) assert.throws(() => api[name](destination, left, boundary, 1), WebAssembly.RuntimeError);
      assert.throws(() => api[name](boundary, left, right, 1), WebAssembly.RuntimeError);
      return result;
    };
    const expected = run(plain);
    assert.deepEqual(run(optimized), expected, name);
    assert.deepEqual(run(fused), expected, name);
    assert.deepEqual(run(native), expected, name);
  }
  console.log(`${names.size} integer and float comparison shapes matched stock SIMD with both transforms, including boundary traps.`);
} finally {
  rmSync(root, { force: true, recursive: true });
}
