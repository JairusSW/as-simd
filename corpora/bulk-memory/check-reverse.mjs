import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const inputs = Uint8Array.from({ length: 131072 }, (_, i) => (i * 197 + (i >>> 5)) & 255);
const allocated = process.argv.includes("--allocated");
const variants = await Promise.all(process.argv.slice(2).filter(arg => arg !== "--allocated").map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  // Portable fallback operations can allocate. Give their test buffers
  // to the allocator so its metadata never shares the observed span.
  const start = allocated ? api.__pin(api.__new(inputs.length + 16, 1)) : api.memory.grow(2) * 65536;
  const bytes = () => new Uint8Array(api.memory.buffer, start, inputs.length);
  return { api, start, bytes };
}));
const last = inputs.length;
for (const [offset, source] of [
  [5, 32781], [32781, 5], [33, 33], [35, 33], [33, 35], [33, 50], [50, 33],
  [last - 1024, 5], [5, last - 1024], [last - 1023, 5],
  [5, last - 1023], [last - 1030, last - 1025],
  [Infinity, 5], [5, Infinity],
]) {
  const small = !Number.isFinite(offset) || !Number.isFinite(source);
  for (const count of small ? [0, 1, 65] : [0, 1, 2, 63, 64, 65, 257, 1024, 0x10000000, 0xffffffff]) {
    for (const name of ["copyBack", "copyBackCount", "copyBackEnds", "fillBack"]) {
      if (allocated && !small && (
        offset + count * 16 > last || (name !== "fillBack" && source + count * 16 > last)
      )) continue;
      const results = variants.map(({ api, start, bytes }) => {
        bytes().set(inputs);
        api.seed?.();
        const address = value => Number.isFinite(value) ? start + value : 0x30000000;
        let result;
        try {
          result = api[name](address(offset), address(source), 0x9175, count);
          if (name === "copyBackEnds" && Number.isFinite(offset)) result -= start;
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          result = "trap";
        }
        return [result, bytes().slice(), api.high?.(), api.byteHigh?.()];
      });
      for (const result of results.slice(1))
        assert.deepEqual(result, results[0], `${name} dst=${offset} src=${source} blocks=${count}`);
    }
  }
}
console.log("Backward bulk loops match overlapping copies, final counters, and writes before traps.");
