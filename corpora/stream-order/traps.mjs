import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = [];
const files = process.argv.slice(2);
if (!files.length)
  files.push(
    "build/corpora/stream-order.wasm",
    "build/corpora/index-native.wasm",
  );
assert.ok(files.length >= 2);
const windowSize = 16384;
for (const path of files) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(path), {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  api.memory.grow(1);
  variants.push(api);
}
for (const name of Object.keys(variants[0]).filter(
  (n) =>
    typeof variants[0][n] === "function" &&
    variants[0][n].length === 4 &&
    !n.startsWith("__"),
)) {
  const cases = [
    [[0, 1537, 3075], 37],
    [[100, 101, 103], 37],
    [[103, 101, 100], 37],
    [[101, 101, 101], 37],
    [[windowSize - 16 * 37, 1, 777], 37],
    ...[255, 256, 257].map(count => [[1, 5003, 10005], count]),
    [[103, 101, 100], 257],
    ...[0, 1, 2].flatMap((index) =>
      [7, 37, 257, 0xffffffff].map((count) => {
        const args = [0, 1537, 3075];
        args[index] = windowSize - 40;
        return [args, count];
      }),
    ),
  ];
  for (const [offsets, count] of cases) {
    const result = variants.map((api) => {
      const size = api.memory.buffer.byteLength;
      const start = size - windowSize;
      const region = new Uint8Array(api.memory.buffer, start, windowSize);
      for (let i = 0; i < region.length; i++) region[i] = (i * 11 + 19) & 255;
      const addresses = offsets.map((offset) => start + offset);
      let trapped = false;
      let returned;
      try {
        returned = api[name](...addresses, count);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return { trapped, returned, bytes: region.slice() };
    });
    for (const actual of result.slice(1))
      assert.deepEqual(
        actual,
        result[0],
        name + " count " + count + " addresses " + offsets,
      );
  }
}
console.log(
  "Early loads preserve traps and all preceding writes at span boundaries.",
);
