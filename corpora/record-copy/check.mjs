import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = "build/corpora/record-copy/";
for (const mode of ["plain", "hand", "auto", "clear", "boxed", "stub", "bulk"]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(dir + mode + ".wasm"), {
    env: {
      abort() {
        throw new Error("abort");
      },
    },
  });
  const page = api.__pin(api.__new(1024, 1));
  for (const [name, d, s] of [
    ["expandFrames", 48, 32],
    ["collectSamples", 32, 48],
  ]) {
    for (const count of [0, 1, 2, 3, 4, 11, 24])
      for (const delta of [-33, -1, 0, 1, 31, 512]) {
        const bytes = new Uint8Array(api.memory.buffer, page, 1024);
        for (let i = 0; i < bytes.length; i++) bytes[i] = (191 * i + 17) & 255;
        const expected = bytes.slice();
        for (let j = 0; j < Math.floor(count / 3); j++) {
          const pos = 77 + j * s + s - 16;
          expected.set(
            expected.slice(pos, pos + 16),
            77 + delta + j * d + d - 16,
          );
        }
        api[name](page + 77 + delta, page + 77, count);
        assert.deepEqual(bytes, expected);
      }
    // Test direct copies at invalid addresses on variants whose heap does
    // not grow while boxing the value.
    if (mode === "boxed") continue;
    api.memory.grow(1);
    const memory = new Uint8Array(api.memory.buffer);
    for (const [dst, src] of [
      [memory.length - d + 1, page],
      [page, memory.length - s + 1],
      [-d + 16, page],
      [page, -s + 16],
    ]) {
      const saved = memory.slice(-64),
        output = memory.slice(page, page + 64);
      assert.throws(() => api[name](dst, src, 3), WebAssembly.RuntimeError);
      assert.deepEqual(memory.slice(-64), saved);
      assert.deepEqual(memory.slice(page, page + 64), output);
    }
  }
}
for (const name of ["auto", "stub"]) {
  const wat = readFileSync(dir + name + ".wat", "utf8");
  assert.match(wat, /i64\.load offset=/);
  assert.match(wat, /i64\.store offset=/);
  for (const fn of ["expandFrames", "collectSamples"]) {
    const start = wat.indexOf("/" + fn + " (param");
    assert.notEqual(start, -1);
    const body = wat.slice(start, wat.indexOf("\n )", start));
    assert.match(body, /i64\.store offset=/);
    assert.doesNotMatch(body, /call \$[^\s]*(?:__new|#(?:get|set):value)/);
  }
}
console.log(
  "Record transfers preserved stride, overlap, tails and trapping spans.",
);
