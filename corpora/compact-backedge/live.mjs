import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const paths = process.argv.slice(2);
const large = paths[0] === "--large-groups";
const inPlace = paths[0] === "--alignment-in-place";
const aligned = paths[0] === "--byte-alignment" || inPlace;
if (large || aligned) paths.shift();
if (!paths.length) paths.push("build/corpora/compact-backedge/live-off.wasm",
  "build/corpora/compact-backedge/live-auto.wasm");
assert.equal(paths.length, 2);
const files = paths.map(name => readFileSync(name));
assert.notDeepEqual(...files);
const apis = await Promise.all(files.map(async file => (await WebAssembly.instantiate(file)).instance.exports));
const counts = aligned ? [31, 32, 33, 63, 64, 65, 1023, 1024, 1025] :
  large ? [255, 256, 257, 259, 260, 263, 264, 1024, 1025] :
  [0, 1, 2, 3, 4, 7, 8, 15, 16, 17, 41];
const layouts = aligned ? [0, 1, 2, 7, 15].map(phase => [phase, inPlace ? phase : 20000 + phase, 40000 + phase, 60000]) :
  [large ? [5, 517, 19007, 36000] : [5, 2, 750, 2048]];
for (const [dst, a, b, result] of layouts) for (const n of counts) {
  for (const api of apis) {
    if (api.memory.buffer.byteLength === 0) api.memory.grow(1);
    const bytes = new Uint8Array(api.memory.buffer);
    for (let i = 0; i < result; ++i) bytes[i] = i * 59 + Math.floor(i / 251) + 7;
    api.run(dst, a, b, n, result);
    assert.deepEqual([...new Uint32Array(api.memory.buffer, result, 4)],
      [dst + n * 16, a + n * 16, b + n * 16, 0xffffffff]);
  }
  assert.deepEqual(new Uint8Array(apis[0].memory.buffer).slice(0, result + 16),
    new Uint8Array(apis[1].memory.buffer).slice(0, result + 16));
}
