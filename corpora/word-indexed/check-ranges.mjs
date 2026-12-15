import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = process.argv.slice(2).map(path => {
  const module = new WebAssembly.Module(readFileSync(path));
  const { exports } = new WebAssembly.Instance(module);
  exports.memory.grow(2);
  return exports;
});
assert.equal(variants.length, 2);

const unsigned = new Set(["rangePcmMagnitude", "rangeLumaBrightness", "rangeVectorGain", "rangeBitmapDifference"]);
for (const name of Object.keys(variants[0]).filter(name => name.startsWith("range"))) {
  const ranges = [[17, 17], [18, 17], [17, 18], [17, 80], [17, 81], [17, 82],
    [0x10000000, 0x10000041]];
  if (unsigned.has(name)) ranges.push([0xffffffc0, 0xffffffff], [0xffffffff, 0]);
  else ranges.push([-45, 22], [0, -1], [-0x80000000, -0x7fffffbf],
    [0x7fffffbf, 0x7fffffff], [-0x80000000, 0x7fffffff]);
  for (const [first, end] of ranges) {
    const cases = [[1024, 4097, 8193], [4098, 4097, 8193], [4097, 4098, 8193],
      [8193, 4097, 8193], [4097, 4097, 4097], [1024, -43, 8193], [-41, 4097, 8193]];
    for (const addresses of cases) {
      const results = variants.map(api => {
        const bytes = new Uint8Array(api.memory.buffer);
        for (let i = 0; i < bytes.length; ++i) bytes[i] = (i * 109 + (i >>> 4) + (i >>> 6)) & 255;
        const bases = addresses.map(address => {
          const effective = address < 0 ? bytes.length + address : address;
          return (effective - (first << 4)) >>> 0;
        });
        let trapped = false;
        try { api[name](...bases, first, end); }
        catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return [trapped, Buffer.from(bytes)];
      });
      assert.deepEqual(results[1], results[0], [name, first, end, ...addresses].join("/"));
    }
  }
}
console.log("Signed and unsigned subranges preserve overlap, wrapped addresses, empty spans, and trap prefixes.");
