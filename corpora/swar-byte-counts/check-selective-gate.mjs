import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert.ok(
  paths.length >= 2,
  "usage: node check-selective-gate.mjs BASE.wasm CANDIDATE.wasm [...] ",
);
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
  assert.equal(typeof api.dnaCanonical, "function");
  const base = api.__pin(api.__new(32768 + 64, 1));
  variants.push({ api, base });
}

const isDNA = (byte) =>
  byte === 65 || byte === 67 || byte === 71 || byte === 84;
const lengths = [0, 1, 2, 31, 127, 128, 129, 255, 1023, 1024, 1025];
for (const pattern of ["sparse", "dense", "all-bytes"]) {
  const input = Uint8Array.from({ length: 32768 }, (_, i) =>
    pattern === "sparse"
      ? (i * 73 + (i >> 3)) & 255
      : pattern === "dense"
        ? [65, 67, 71, 84][i & 3]
        : i & 255,
  );
  for (const { api, base } of variants) {
    new Uint8Array(api.memory.buffer, base + 1, input.length).set(input);
    for (const blocks of lengths) {
      const expected = input
        .subarray(0, blocks * 16)
        .reduce((count, byte) => count + Number(isDNA(byte)), 0);
      assert.equal(
        api.dnaCanonical(base + 1, blocks),
        expected,
        `${pattern}: ${blocks} blocks`,
      );
    }
  }
}
for (const { api } of variants) {
  const end = api.memory.buffer.byteLength;
  const bytes = new Uint8Array(api.memory.buffer, end - 2048, 2048);
  bytes.fill(65);
  assert.equal(api.dnaCanonical(end - 2048, 128), 2048);
  assert.throws(
    () => api.dnaCanonical(end - 2047, 128),
    WebAssembly.RuntimeError,
  );
}
console.log(
  "Selective byte gate matches exact counts and memory-edge traps on sparse, dense, and full-byte inputs.",
);
