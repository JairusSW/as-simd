import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const inputs = Uint8Array.from({ length: 131072 }, (_, i) => (i * 197 + (i >>> 5)) & 255);
const variants = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const start = api.memory.grow(2) * 65536;
  return { api, start, bytes: new Uint8Array(api.memory.buffer, start, inputs.length) };
}));
const last = inputs.length;
for (const [offset, source] of [
  [5, 32781], [32781, 5], [33, 33], [35, 33], [33, 35], [33, 50], [50, 33],
  [last - 1024, 5], [5, last - 1024], [last - 1023, 5],
  [5, last - 1023], [last - 1030, last - 1025],
]) {
  for (const count of [0, 1, 2, 63, 64, 65, 257, 1024, 0x10000000, 0xffffffff]) {
    for (const name of ["copyBack", "copyBackCount", "copyBackEnds", "fillBack"]) {
      const results = variants.map(({ api, start, bytes }) => {
        bytes.set(inputs);
        let result;
        try {
          result = api[name](start + offset, start + source, 0x9175, count);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          result = "trap";
        }
        return [result, bytes.slice()];
      });
      for (const result of results.slice(1))
        assert.deepEqual(result, results[0], `${name} dst=${offset} src=${source} blocks=${count}`);
    }
  }
}
console.log("Backward bulk loops match overlapping copies, final counters, and writes before traps.");
