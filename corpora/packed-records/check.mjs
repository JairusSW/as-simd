import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const path of process.argv.slice(2)) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(path), {
    env: {
      abort() {
        throw Error("AS abort");
      },
    },
  });
  const length = 4096,
    p = api.__pin(api.__new(length, 1));
  const seed = Uint8Array.from({ length }, (_, i) => i * 13 + (i >> 3));
  for (const n of [0, 1, 2, 7, 8, 63])
    for (const [dst, src] of [
      [1, 3],
      [3, 1],
      [17, 17],
      [2051, 13],
    ]) {
      const expected = seed.slice();
      for (let i = 0; i < n; i++) {
        const record = src + (n - i - 1) * 16;
        expected.set(seed.subarray(record, record + 16), dst + i * 16);
      }
      new Uint8Array(api.memory.buffer, p, length).set(seed);
      api.reverseRecords(p + dst, p + src, n);
      assert.deepEqual(
        new Uint8Array(api.memory.buffer, p, length),
        expected,
        path,
      );
    }
  api.__unpin(p);
}
console.log(
  "Reversed records match the snapshot oracle across disjoint and overlapping spans.",
);
