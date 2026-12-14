import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const profiles = ["plain", "control", "hand", "bucket", "probe", "sample"];
const variants = await Promise.all(profiles.map(async name => {
  const wasm = readFileSync(join(dir, name + ".wasm"));
  const { instance } = await WebAssembly.instantiate(wasm, { env: { abort() { throw Error("abort"); } } });
  const api = instance.exports;
  const base = api.memory.grow(1) * 65536;
  return { name, wasm, api, base, bytes: new Uint8Array(api.memory.buffer, base, 65536) };
}));
for (const name of ["bucket", "probe", "sample"])
  assert.notDeepEqual(variants.find(v => v.name === name).wasm, variants[1].wasm);

const kernels = [["audioGain", 2], ["hdrAttenuation", 0.25], ["normalizePower", 0.25]];
const patterns = [];
for (const sign of [0, 0x80000000]) {
  for (const exp of Array.from({ length: 256 }, (_, i) => i)) {
    for (const mantissa of [0, 1, 0x400000, 0x7ffffe])
      patterns.push((sign | (exp << 23) | mantissa) >>> 0);
  }
}
const center = patterns.filter(bits => ((bits ^ (bits << 1)) & 0x40000000) !== 0);
for (const [kernel, factor] of kernels) {
  for (const values of [patterns, center]) for (const { name, api, base, bytes } of variants) {
    const input = new DataView(new ArrayBuffer(values.length * 4));
    values.forEach((bits, i) => input.setUint32(i * 4, bits, true));
    const expected = new DataView(new ArrayBuffer(input.byteLength));
    for (const [src, dst] of [[3, 27001], [3, 3], [7, 3]]) {
      bytes.fill(0xa5);
      bytes.set(new Uint8Array(input.buffer), src);
      api[kernel](base + dst, base + src, 0, values.length / 4);
      const output = new DataView(bytes.buffer, base + dst, input.byteLength);
      for (let i = 0; i < input.byteLength; i += 4) {
        const exact = input.getFloat32(i, true) * factor;
        if (Number.isNaN(exact)) {
          assert.ok(Number.isNaN(output.getFloat32(i, true)), `${name} ${kernel} NaN ${i}`);
          assert.ok(output.getUint32(i, true) & 0x00400000, `${name} ${kernel} quiet bit ${i}`);
        } else {
          expected.setFloat32(i, exact, true);
          assert.equal(output.getUint32(i, true), expected.getUint32(i, true), `${name} ${kernel} lane ${i}`);
        }
      }
      if (dst > src) assert.equal(bytes[dst + input.byteLength], 0xa5);
    }
  }

  // Ordinary lanes exercise grouped stores. Put a short source or
  // destination at the memory boundary and compare the committed prefix.
  for (const [src, dst, blocks] of [
    [3, 5, 17], [7, 0, 19], [65536 - 271, 1025, 17],
    [1, 65536 - 269, 17], [1, 65536 - 15, 16],
  ]) {
    const snapshots = variants.map(({ api, base, bytes }) => {
      bytes.fill(0xa5);
      const data = new DataView(bytes.buffer, base, bytes.length);
      for (let i = 0; i + 4 <= Math.min(blocks * 16, bytes.length - src); i += 4)
        data.setFloat32(src + i, ((i * 47) % 73 + 1) / 32, true);
      let trapped = false;
      try { api[kernel](base + dst, base + src, 0, blocks); }
      catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [trapped, bytes.slice()];
    });
    for (const result of snapshots.slice(1)) assert.deepEqual(result, snapshots[0], `${kernel} ${src}/${dst}`);
  }
}
console.log("Power-of-two scale matched binary32 results, NaNs, overlap, and writes before traps.");
