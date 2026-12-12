import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(2) * 65536;
  const view = new Uint8Array(api.memory.buffer, base, 131072);
  return { api, base, view };
}));

const input = Uint8Array.from({ length: 131072 }, (_, i) => (i * 239 + (i >>> 3)) & 255);
for (const [dst, src] of [[3, 37001], [5, 7], [19, 1], [11, 11], [130031, 1], [9, 131062], [9, 131060]]) {
  for (const blocks of [0, 1, 63, 255, 256, 257, 511, 4096, 65536, 0x10000000, 0xffffffff]) {
    for (const name of ["rgbaFill", "audioPattern", "repeatRecord", "repeatRecordBack"]) {
      const results = variants.map(({ api, base, view }) => {
        view.set(input);
        let result;
        try {
          result = api[name](base + dst, base + src, 0, blocks);
          if (name.endsWith("Fill") || name === "audioPattern") result -= base;
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          result = "trap";
        }
        return [result, view.slice()];
      });
      for (const actual of results.slice(1))
        assert.deepEqual(actual, results[0], `${name} dst=${dst} src=${src} blocks=${blocks}`);
    }
  }
}
console.log("Pattern fills preserve the stored bytes, captured input, final cursors, and trap order.");
