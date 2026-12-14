import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const root = "build/broadcast-shift-tests";
mkdirSync(root, { recursive: true });
const source = `${root}/cases.ts`;
const product = "i16x8.mul(v128.load(a), i16x8.splat(gain))";
const operations = {
  logical: ["shr_u", `i16x8.add(${product}, i16x8.splat(31))`],
  signed: ["shr_s", `i16x8.sub(v128.load(b), ${product})`],
  left: ["shl", product],
};
writeFileSync(source, `
import { v128_swar } from "../../assembly/v128/fallback";
import { i16x8_swar, remember_i16x8_high } from "../../assembly/v128/lanes";
export function prime(): void {
  v128_swar(0, 0x12345678);
  remember_i16x8_high(0x87654321);
}
export function vectorHigh(): u64 { return v128_swar.take_hi(); }
export function laneHigh(): u64 { return i16x8_swar.take_hi(); }
${Object.entries(operations).map(([name, [shift, value]]) => `
export function ${name}(dst: usize, a: usize, b: usize, gain: i16, n: i32): void {
  switch (n & 15) {
    ${Array.from({ length: 16 }, (_, i) =>
      `case ${i}: v128.store(dst, i16x8.${shift}(${value}, ${i & 1 ? i - 16 : i + 16})); return;`).join("\n    ")}
  }
}
`).join("")}
`);
const variants = [];
for (const mode of ["unfused", "fused"]) {
  const path = `${root}/${mode}.wasm`;
  execFileSync("node_modules/.bin/asc", [source, "--config", "none", "--disable", "simd",
    "--transform", "./transform", "--runtime", "stub", "--exportRuntime", "-O3", "-o", path], {
    env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_WORD_ARITHMETIC: "1",
      AS_SIMD_WORD_BROADCAST_MULTIPLY: "residual", AS_SIMD_WORD_BROADCAST_SHIFT: mode === "fused" ? "1" : "0" },
  });
  const binary = readFileSync(path);
  const { instance: { exports: api } } = await WebAssembly.instantiate(binary, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  variants.push({ binary, api });
}
assert.notDeepEqual(variants[0].binary, variants[1].binary);
const left = [0, 1, 0x7fff, 0x8000, 0xfffe, 0xffff, 0x5555, 0xaaaa];
const right = [0xfffe, 0xffff, 0x8000, 1, 0x7fff, 0, 0x7123, 0x9234];
for (const { api } of variants) {
  const { memory } = api;
  const base = api.__pin(api.__new(128, 1));
  let buffer = memory.buffer;
  let view = new DataView(buffer, base, 128);
  const a = 1, b = 37, out = 71;
  for (const name of Object.keys(operations)) {
    for (let gain = 0; gain < 65536; gain++) {
      const shift = (gain ^ (gain >>> 4)) & 15;
      const dst = gain & 1 ? out : a + 1;
      left.forEach((value, i) => view.setUint16(a + 2 * i, value, true));
      right.forEach((value, i) => view.setUint16(b + 2 * i, value, true));
      api[name](base + dst, base + a, base + b, gain, shift);
      if (buffer !== memory.buffer) {
        buffer = memory.buffer;
        view = new DataView(buffer, base, 128);
      }
      for (let i = 0; i < 8; ++i) {
        const product = left[i] * gain;
        const want = name === "logical" ? ((product + 31) & 0xffff) >>> shift :
          name === "signed" ? ((right[i] - product) << 16 >> 16) >> shift : product << shift;
        const got = view.getUint16(dst + 2 * i, true);
        if (got !== (want & 0xffff)) assert.equal(got, want & 0xffff, `${name} ${gain} ${shift} lane ${i}`);
      }
    }
  }
}
for (const name of Object.keys(operations)) {
  for (const [dst, a, b] of [[65529, 5, 37], [77, 65529, 37], [77, 5, 65529], [6, 5, 37]]) {
    const snapshots = variants.map(({ api }) => {
      // Leave space for fallback allocations before the page under test.
      api.memory.grow(2);
      const base = api.memory.buffer.byteLength - 65536;
      const bytes = new Uint8Array(api.memory.buffer, base);
      for (let i = 0; i < 128; ++i) bytes[i] = bytes[65535 - i] = (i * 39 + 105) & 255;
      api.prime();
      let trapped = false;
      try {
        api[name](base + dst, base + a, base + b, -32768, 13);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [trapped, api.vectorHigh(), api.laneHigh(), bytes.slice(0, 128), bytes.slice(-128)];
    });
    assert.deepEqual(...snapshots, `${name} scratch and writes when called with ${dst}, ${a}, ${b}`);
  }
}
console.log("Fused shifts match the scalar oracle for every coefficient and preserve scratch state and traps.");
