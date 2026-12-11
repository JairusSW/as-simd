import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const wide = files[0] === "--wide";
if (wide) files.shift();
const lookaheadLimit = wide ? 32 : 8;
assert.ok(files.length > 1);
const apis = [];
for (const file of files) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(1);
  apis.push(api);
}
const size = 16384;
const initial = Uint8Array.from({ length: size }, (_, i) => (i * 29 + (i >>> 3)) & 255);
const cases = [];
for (const count of [0, 1, 7, 8, 9, 14, 15, 16, 17, 30, 31, 37, 257]) {
  const bytes = count * 16;
  cases.push([17, 1027, count], [17, 21, count], [21, 17, count], [17, 17, count]);
  cases.push([17, 18, count], [17, 19, count]);
  if (bytes > 0) {
    for (let lookahead = 0; lookahead <= lookaheadLimit; lookahead++)
      cases.push([0, size - bytes - lookahead, count]);
    cases.push([size - bytes, 1, count], [size - bytes + 1, 1, count]);
  }
}
cases.push([0, size - 40, 0xffffffff], [size - 40, 0, 0xffffffff]);
for (const name of Object.keys(apis[0]).filter(name =>
  typeof apis[0][name] === "function" && !name.startsWith("__"))) {
  for (const [dst, src, count] of cases) {
    const observed = apis.map(api => {
      const base = api.memory.buffer.byteLength - size;
      const bytes = new Uint8Array(api.memory.buffer, base, size);
      bytes.set(initial);
      let trapped = false;
      let value;
      try {
        value = api[name](base + dst, base + src, count);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return { value, trapped, bytes: bytes.slice() };
    });
    for (const [i, actual] of observed.slice(1).entries())
      assert.deepEqual(actual, observed[0], `${files[i + 1]} ${name} ${dst} ${src} ${count}`);
  }
}
console.log("Native byte windows preserved overlap, exact spans, and writes before a trap.");
