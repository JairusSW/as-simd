import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const names = new Map();
const source = [];
for (const bits of [8, 16]) {
  const small = `i${bits}x${128 / bits}`;
  const wide = `i${bits * 2}x${64 / bits}`;
  for (const compare of ["lt_s", "le_s", "gt_s", "ge_s", "lt_u", "le_u", "gt_u", "ge_u", "eq", "ne"]) {
    for (const extension of ["s", "u"]) {
      const name = `gate${names.size}`;
      names.set(name, { bits, ordered: compare !== "eq" && compare !== "ne" });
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
    }
  }
}

mkdirSync("build", { recursive: true });
const root = mkdtempSync("build/packed-word-oracle-");
try {
  writeFileSync(`${root}/input.ts`, source.join("\n"));
  const compile = (variant, mode, enabled, repaired = "0") => {
    const file = `${root}/${variant}.wasm`;
    execFileSync("node_modules/.bin/asc", [
      `${root}/input.ts`, "--config", "none", mode === "simd" ? "--enable" : "--disable", "simd",
      "--initialMemory", "16", "--exportRuntime", "-O3", "-o", file, "-t", `${root}/${variant}.wat`,
      ...(mode === "swar" ? ["--transform", "./transform"] : []),
    ], {
      stdio: "inherit",
      env: {
        ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "v8",
        AS_SIMD_EXTENDED_NARROW_MASKS: enabled, AS_SIMD_WORD_REPAIRED_COMPARE: repaired,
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
  const wat = readFileSync(`${root}/auto.wat`, "utf8");
  const fusedWat = readFileSync(`${root}/fused.wat`, "utf8");
  assert.doesNotMatch(wat, /^\s+(?:v128|[if]\d+x\d+)\./m);
  assert.doesNotMatch(fusedWat, /^\s+(?:v128|[if]\d+x\d+)\./m);
  const bodies = text => new Map(Array.from(
    text.matchAll(/^ \(func \$[^\n]*\/(gate\d+) [^\n]*\n([\s\S]*?)^ \)$/gm),
    ([, name, body]) => [name, body],
  ));
  const controlBodies = bodies(readFileSync(`${root}/control.wat`, "utf8"));
  const optimizedBodies = bodies(wat);
  const fusedBodies = bodies(fusedWat);
  assert.equal(controlBodies.size, names.size);
  assert.equal(optimizedBodies.size, names.size);
  assert.equal(fusedBodies.size, names.size);
  const boundaries = [0, 1, 32766, 32767, 32768, 32769, 65534, 65535];
  for (const [name, { bits, ordered }] of names) {
    assert.notEqual(optimizedBodies.get(name), controlBodies.get(name), `${name} was not rewritten`);
    if (ordered) assert.notEqual(fusedBodies.get(name), optimizedBodies.get(name), `${name} was not fused`);
    else assert.equal(fusedBodies.get(name), optimizedBodies.get(name), name);
    const length = bits === 8 ? 65536 : 8192;
    const run = ({ api, start }) => {
      const left = start + 1, right = start + 65536 + 17, destination = start + 131072 + 33;
      const data = new DataView(api.memory.buffer);
      for (let byte = 0; byte < length; byte += bits / 8) {
        if (bits === 8) {
          data.setUint8(left + byte, byte & 255);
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
      assert.throws(() => api[name](destination, left, boundary, 1), WebAssembly.RuntimeError);
      assert.throws(() => api[name](boundary, left, right, 1), WebAssembly.RuntimeError);
      return result;
    };
    const expected = run(plain);
    assert.deepEqual(run(optimized), expected, name);
    assert.deepEqual(run(fused), expected, name);
  }
  console.log(`${names.size} mixed-sign SWAR comparisons matched stock SIMD, including boundary traps.`);
} finally {
  rmSync(root, { force: true, recursive: true });
}
