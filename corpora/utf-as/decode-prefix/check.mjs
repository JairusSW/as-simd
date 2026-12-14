import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const modules = [];
const paths = process.argv.slice(2);
if (!paths.length) paths.push(...["simd-auto", "prefix-0", "prefix-1", "prefix-2"].map(
  name => "build/corpora/utf-word-packing/" + name + ".wasm",
));
assert.ok(paths.length >= 2);
for (const path of paths) {
  modules.push(new WebAssembly.Module(readFileSync(path)));
}
const imports = { env: { abort() { throw Error("abort"); } } };
for (const [src, dst] of [
  [1, 8197],
  [513, 515],
  [513, 20],
  [513, 65504],
  [65500, 1025],
])
  for (const len of [0, 16, 63, 79, 80, 127, 128, 144, 255, 513])
    for (const index of [0, 7, 15, 16, 31, 32, 47, 48, 63, 64, 95, 128, 800]) {
      const results = modules.map(module => {
        // Start every edge case with the same relative end of memory.
        const { exports: api } = new WebAssembly.Instance(module, imports);
        const base = api.memory.grow(1) * 65536;
        const bytes = new Uint8Array(api.memory.buffer, base, 65536);
        bytes.fill(0x71);
        if (src + index < 65536) bytes[src + index] = 0xff;
        let ret;
        try {
          ret = api.utf8_to_utf16le(base + src, len, base + dst);
        } catch (e) {
          assert.ok(e instanceof WebAssembly.RuntimeError);
          ret = "trap";
        }
        return [ret, new Uint8Array(api.memory.buffer, base, 65536).slice()];
      });
      for (const value of results.slice(1))
        assert.deepEqual(value, results[0], [src, dst, len, index].join("/"));
    }
console.log(
  "Decoder load schedules preserved invalid input results, aliasing and partial writes.",
);
