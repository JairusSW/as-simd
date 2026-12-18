import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [directory] = process.argv.slice(2);
const modules = await Promise.all(["plain", "hand", "control", "auto"].map(async profile => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(
    readFileSync(join(directory, profile + ".wasm")), { env: { abort() { throw new Error("AssemblyScript abort"); } } },
  );
  api.memory.grow(1);
  return api;
}));
const programs = ["cameraToOpaqueArgb", "stereoToOffsetBinary", "inverseAlphaPreview"];
for (const kernel of programs) {
  for (const [dst, src, blocks] of [
    [64, 128, 0], [64, 128, 1], [64, 128, 16], [128, 64, 16],
    [67, 65, 31], [65, 67, 31], [64, 64, 31], [927, 31, 2],
    [991, 32, 3], [32, 991, 3], [1009, 32, 1], [32, 1009, 1],
  ]) {
    const outcomes = modules.map(api => {
      const base = api.memory.buffer.byteLength - 1024;
      const memory = new Uint8Array(api.memory.buffer, base);
      memory.set(Uint8Array.from({ length: memory.length }, (_, i) => (i * 173) ^ (i >>> 3)));
      let trapped = false;
      try {
        api[kernel](base + dst, base + src, 0, blocks);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      assert.equal(trapped, Math.max(dst, src) + blocks * 16 > memory.length);
      return [trapped, [...memory]];
    });
    for (const outcome of outcomes.slice(1)) assert.deepEqual(outcome, outcomes[0], `${kernel} ${dst} ${src} ${blocks}`);
  }
}
console.log("Byte-map profiles matched every output, overlap, and trapping span.");
