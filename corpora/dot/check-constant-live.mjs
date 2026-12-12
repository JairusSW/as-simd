import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async file =>
  (await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  })).instance.exports));
const initial = Uint8Array.from({ length: 128 }, (_, i) => (i * 71 + 21) & 255);
for (const api of variants) api.memory.grow(1);

const kernels = Object.keys(variants[0]).filter(name => typeof variants[0][name] === "function" && variants[0][name].length === 4);
assert.ok(kernels.length > 0);
for (const kernel of kernels) {
  for (const [dst, src, acc] of [[75, 1, 38], [12, 2, 37], [119, 5, 27], [1, 119, 38], [20, 4, 119]]) {
    const outcomes = variants.map(api => {
      const start = api.memory.buffer.byteLength - initial.length;
      const bytes = new Uint8Array(api.memory.buffer, start);
      bytes.set(initial);
      api.seedScratch();
      let trapped = false;
      try {
        api[kernel](start + dst, start + src, start + acc, 1);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [
        trapped, bytes.slice(), api.vectorScratch(), api.byteScratch(), api.halfwordScratch(), api.wordScratch(),
      ];
    });
    for (const actual of outcomes.slice(1)) assert.deepEqual(actual, outcomes[0], `${kernel} ${dst} ${src} ${acc}`);
  }
}
