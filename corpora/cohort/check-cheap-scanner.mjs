import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert.ok(
  paths.length >= 2,
  "usage: node check-cheap-scanner.mjs BASE.wasm CANDIDATE.wasm",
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
  assert.equal(typeof api.utf8Codepoints, "function");
  const base = api.memory.grow(1) * 65536;
  variants.push({ api, base });
}

const expected = (byte) => byte < 0x80 || byte >= 0xc0;
for (const pattern of ["ascii", "continuations", "all-bytes"]) {
  const input = Uint8Array.from({ length: 32768 }, (_, i) =>
    pattern === "ascii"
      ? 65
      : pattern === "continuations"
        ? 0x80 + (i & 63)
        : i & 255,
  );
  for (const { api, base } of variants) {
    new Uint8Array(api.memory.buffer, base + 1, input.length).set(input);
    for (const blocks of [0, 1, 2, 31, 127, 128, 129, 255, 1023, 1024, 1025]) {
      const count = input
        .subarray(0, blocks * 16)
        .reduce((sum, byte) => sum + Number(expected(byte)), 0);
      assert.equal(
        api.utf8Codepoints(base + 1, blocks),
        count,
        `${pattern}: ${blocks} blocks`,
      );
    }
  }
}
for (const { api } of variants) {
  const end = api.memory.buffer.byteLength;
  new Uint8Array(api.memory.buffer, end - 2048, 2048).fill(65);
  assert.equal(api.utf8Codepoints(end - 2048, 128), 2048);
  assert.throws(
    () => api.utf8Codepoints(end - 2047, 128),
    WebAssembly.RuntimeError,
  );
}
console.log(
  "Cheap scanner batching preserves counts and memory-edge traps across long spans.",
);
