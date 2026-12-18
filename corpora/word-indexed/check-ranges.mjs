import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [plain, automatic, fixture] = process.argv.slice(2);
const modules = [plain, automatic].map(path => new WebAssembly.Module(readFileSync(path)));
const byteStride = fixture === "native-bytes";
function instantiate(module) {
  return new WebAssembly.Instance(module, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  }).exports;
}
assert.equal(modules.length, 2);

const unsigned = new Set(["rangePcmMagnitude", "rangeLumaBrightness", "rangeVectorGain", "rangeBitmapDifference",
  "rangeGuardedDifference", "rangeShadowedMagnitude"]);
const arithmetic = new Set(["rangeByteResidual", "rangeDepthBlend", "rangePixelBlend", "rangeCounterAdd", "rangeTimestampDelta"]);
for (const { name } of WebAssembly.Module.exports(modules[0]).filter(({ name }) => name.startsWith(byteStride ? "bytes" : "range"))) {
  const zeroStart = name === "bytesSignedZero";
  const ranges = zeroStart ? [[0, -1], [0, 0], [0, 1], [0, 16], [0, 17], [0, 0x7fffffff]] :
    [[17, 17], [18, 17], [17, 18], [17, 80], [17, 81], [17, 82],
    [0x10000000, 0x10000041]];
  if (name === "bytesSignedMagnitude") ranges.push([-45, 3], [0, -1], [-0x80000000, -0x7fffffbf],
    [0x7ffffff1, 0x7fffffff]);
  else if (byteStride && !zeroStart) ranges.push([0, 17], [13, 13 + 16 * 4097 - 1], [0xffffffd3, 0xfffffff0],
    [0xfffffff1, 0xffffffff], [0xffffffff, 0]);
  else if (!byteStride && unsigned.has(name)) ranges.push([0xffffffc0, 0xffffffff], [0xffffffff, 0]);
  else if (!byteStride) ranges.push([-45, 22], [0, -1], [-0x80000000, -0x7fffffbf],
    [0x7fffffbf, 0x7fffffff], [-0x80000000, 0x7fffffff]);
  for (const [first, end] of ranges) {
    const potentiallyWrapping = byteStride && end > (name.includes("Signed") ? 0x7ffffff0 : 0xfffffff0);
    const cases = end - first > 128 || potentiallyWrapping ? [[1024, -43, 8193], [-41, 4097, 8193]] :
      [[1024, 4097, 8193], [4098, 4097, 8193], [4097, 4098, 8193],
      [8193, 4097, 8193], [4097, 4097, 4097], [1024, 4097, 4097], [4098, 4097, 4097],
      [1024, -43, 8193], [-41, 4097, 8193], [1024, -43, -43], [-41, 4097, 4097]];
    for (const addresses of cases) {
      const results = modules.map(module => {
        // The stub allocator has no collector. Each case starts with a
        // fresh heap so an allocating fallback cannot reach the test window.
        const api = instantiate(module);
        const base = api.memory.buffer.byteLength - 131072;
        const bytes = new Uint8Array(api.memory.buffer, base);
        if (name.includes("Vector")) {
          const view = new DataView(bytes.buffer);
          for (let i = 0; i < bytes.length; i += 4)
            view.setFloat32(i, ((i * 109) % 1003 - 501) * 0.125, true);
        } else if (arithmetic.has(name)) {
          let random = 0x30e3a857;
          for (let i = 0; i < bytes.length; ++i) {
            random = Math.imul(random, 1664525) + 1013904223 | 0;
            bytes[i] = (i & 16) ? random >>> 24 : 0xff;
          }
        } else {
          for (let i = 0; i < bytes.length; ++i) bytes[i] = (i * 109 + (i >>> 4) + (i >>> 6)) & 255;
        }
        const bases = addresses.map(address => {
          const effective = address < 0 ? bytes.length + address : address;
          return (base + effective - (byteStride ? first : first << 4)) >>> 0;
        });
        let trapped = false;
        try {
          if (zeroStart) api[name](...bases, end);
          else api[name](...bases, first, end);
        }
        catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return [trapped, Buffer.from(bytes)];
      });
      const context = [name, first, end, ...addresses].join("/");
      assert.equal(results[1][0], results[0][0], `${context} trap`);
      if (!results[1][1].equals(results[0][1])) {
        const offset = results[1][1].findIndex((byte, i) => byte !== results[0][1][i]);
        assert.equal(results[1][1][offset], results[0][1][offset], `${context} byte ${offset}`);
      }
    }
  }
}
console.log("Indexed subranges preserve overlap, wrapped addresses, empty spans, and trap prefixes.");
