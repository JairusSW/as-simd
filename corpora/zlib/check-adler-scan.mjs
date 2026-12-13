import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const [directory, ...profiles] = process.argv.slice(2);
for (const profile of profiles.length ? profiles : ["plain", "hand", "control", "auto"]) {
  const wasm = readFileSync(`${directory}/app-${profile}.wasm`);
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw new WebAssembly.RuntimeError("AssemblyScript abort"); } },
  });
  api.memory.grow(4);
  const bytes = new Uint8Array(api.memory.buffer);
  const input = 4103;
  for (const len of [0, 16, 32, 48, 64, 80, 5536, 5552, 5568, 65536, 131072]) {
    for (const maximum of [false, true]) {
      for (let i = 0; i < len; i++) bytes[input + i] = maximum ? 255 : (i * 139 + (i >> 8)) & 255;
      const encoded = deflateSync(bytes.subarray(input, input + len), { level: 0 });
      const expected = encoded.readUInt32BE(encoded.length - 4);
      assert.equal(api.adlerScan(0, input, 0, len / 16) >>> 0, expected, `${profile}, ${len} bytes`);
    }
  }
  assert.throws(() => api.adlerScan(0, bytes.length - 31, 0, 2), WebAssembly.RuntimeError);
}
console.log("The Adler scans matched zlib checksums and trapped on out-of-bounds input.");
