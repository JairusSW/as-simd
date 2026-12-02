import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = [];
for (const path of process.argv.slice(2)) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(path), {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const base = api.__new
    ? api.__pin(api.__new(65536, 1))
    : api.memory.grow(1) * 65536;
  variants.push({ api, base });
}
assert.ok(variants.length >= 2);
const input = Uint8Array.from(
  { length: 2048 },
  (_, i) => (i * 73 + (i >> 3)) & 255,
);
for (const [name, fn] of Object.entries(variants[0].api)) {
  if (typeof fn !== "function" || name.startsWith("__")) continue;
  for (const blocks of [0, 1, 2, 3, 4, 5, 7, 8, 9, 16, 31, 32]) {
    for (const dst of [3, 1024]) {
      const outputs = variants.map(({ api, base }) => {
        new Uint8Array(api.memory.buffer, base, input.length).set(input);
        const result =
          fn.length === 2
            ? api[name](base + 1, blocks)
            : fn.length === 3
              ? api[name](base + dst, base + 1, blocks)
              : api[name](base + dst, base + 1, base + 513, blocks);
        return [
          result,
          new Uint8Array(api.memory.buffer, base, input.length).slice(),
        ];
      });
      for (const output of outputs.slice(1))
        assert.deepEqual(
          output,
          outputs[0],
          name + " blocks=" + blocks + " dst=" + dst,
        );
    }
  }
}
console.log(
  "All application kernels agree across block tails, unaligned pointers and overlapping spans.",
);
