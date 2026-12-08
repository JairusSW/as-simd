import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const paths = process.argv.slice(2);
if (!paths.length) paths.push("build/corpora/compact-backedge/live-off.wasm",
  "build/corpora/compact-backedge/live-auto.wasm");
assert.equal(paths.length, 2);
const files = paths.map(name => readFileSync(name));
assert.notDeepEqual(...files);
const apis = await Promise.all(files.map(async file => (await WebAssembly.instantiate(file)).instance.exports));
for (const n of [0, 1, 2, 3, 4, 7, 8, 15, 16, 17, 41]) {
  for (const api of apis) {
    if (api.memory.buffer.byteLength === 0) api.memory.grow(1);
    const bytes = new Uint8Array(api.memory.buffer);
    for (let i=0; i<2048; ++i) bytes[i] = i*59+7;
    api.run(5, 2, 750, n, 2048);
    assert.deepEqual([...new Uint32Array(api.memory.buffer, 2048, 4)],
      [5+n*16, 2+n*16, 750+n*16, 0xffffffff]);
  }
  assert.deepEqual(new Uint8Array(apis[0].memory.buffer).slice(0, 2064),
    new Uint8Array(apis[1].memory.buffer).slice(0, 2064));
}
