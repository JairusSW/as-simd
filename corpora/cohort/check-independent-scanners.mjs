import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert.ok(
  paths.length >= 2,
  "usage: node check-independent-scanners.mjs BASE.wasm CANDIDATE.wasm",
);
const predicates = {
  asciiBytes: (byte) => byte < 128,
  highBytes: (byte) => byte >= 128,
  zeroBytes: (byte) => byte === 0,
};
const variants = [];
for (const path of paths) {
  const { instance } = await WebAssembly.instantiate(readFileSync(path), {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const api = instance.exports;
  for (const name of Object.keys(predicates))
    assert.equal(typeof api[name], "function");
  const base = api.memory.grow(1) * 65536;
  variants.push({ api, base });
}

for (const pattern of ["ascii", "high", "zero", "all-bytes"]) {
  const input = Uint8Array.from({ length: 32768 }, (_, i) =>
    pattern === "ascii"
      ? 65
      : pattern === "high"
        ? 128 + (i & 127)
        : pattern === "zero"
          ? 0
          : i & 255,
  );
  for (const { api, base } of variants) {
    new Uint8Array(api.memory.buffer, base + 1, input.length).set(input);
    for (const blocks of [0, 1, 2, 31, 127, 128, 129, 255, 1023, 1024, 1025]) {
      const bytes = input.subarray(0, blocks * 16);
      for (const [name, predicate] of Object.entries(predicates)) {
        const count = bytes.reduce(
          (sum, byte) => sum + Number(predicate(byte)),
          0,
        );
        assert.equal(
          api[name](base + 1, blocks),
          count,
          `${name}: ${pattern}: ${blocks} blocks`,
        );
      }
    }
  }
}
for (const { api } of variants) {
  const end = api.memory.buffer.byteLength;
  new Uint8Array(api.memory.buffer, end - 2048, 2048).fill(0);
  for (const [name, predicate] of Object.entries(predicates)) {
    assert.equal(api[name](end - 2048, 128), predicate(0) ? 2048 : 0);
    assert.throws(() => api[name](end - 2047, 128), WebAssembly.RuntimeError);
  }
}
console.log(
  "Independent byte scanners match exact counts, long spans and memory-edge traps.",
);
