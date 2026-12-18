import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
assert.ok(files.length >= 2);
const apis = await Promise.all(files.map(async path => {
  const { instance } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  // Keep lazy allocator initialization outside the separate trap window.
  instance.exports.__pin(instance.exports.__new(16, 1));
  instance.exports.memory.grow(1);
  return instance.exports;
}));

const size = 65536;
const input = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >>> 3)) & 255);
const windows = [[17, 1027], [17, 17], [17, 21], [21, 17], [17, size - 40], [size - 31, 17]];
for (const name of ["minimumFrom", "maximumBytes", "minimumSignedBytes"]) {
  const indexed = name === "minimumFrom";
  const signed = name !== "maximumBytes";
  const step = indexed ? 1 : 16;
  const starts = signed ? [-19, 0, 3, 0x10000001] : [0, 3, 0x10000001];
  const cases = starts.flatMap(first => [-1, 0, 1, 7 * step, 8 * step, 9 * step + 1, 257 * step].flatMap(distance =>
    windows.map(([dst, src]) => ({ first, end: first + distance, dst, src }))));
  if (!indexed) {
    // Advancing past the largest representable index wraps. A source trap
    // after the wrap terminates the original loop and exposes prior writes.
    const end = signed ? 0x7fffffff : 0xffffffff;
    cases.push({ first: end - 13, end, dst: 17, src: size - 40 });
  }
  for (const { first, end, dst, src } of cases) {
    const displacement = indexed ? first << 4 : first;
    const observed = apis.map(api => {
      const start = api.memory.buffer.byteLength - size;
      const bytes = new Uint8Array(api.memory.buffer, start, size);
      bytes.set(input);
      let trapped = false;
      try {
        api[name](start + dst - displacement, start + src - displacement, first, end);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError, name + " " + first + " " + end + ": " + error);
        trapped = true;
      }
      return { trapped, bytes: bytes.slice() };
    });
    for (const actual of observed.slice(1))
      assert.deepEqual(actual, observed[0], name + " " + first + " " + end + " dst=" + dst + " src=" + src);
  }
}
console.log("Indexed byte windows preserved range bounds, wrapped indices, aliases, and writes before traps.");
