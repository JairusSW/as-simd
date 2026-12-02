import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const variant of ["native", "native-auto", "auto", "inline", "hand", "boxed"]) {
  const {
    instance: { exports: e },
  } = await WebAssembly.instantiate(
    readFileSync("build/corpora/managed-records/" + variant + ".wasm"),
    {
      env: {
        abort() {
          throw Error(variant);
        },
      },
    },
  );
  const length = 16 * 129;
  const p = e.__pin(e.__new(length + 1, 1)) + 1;
  const bytes = () => new Uint8Array(e.memory.buffer);
  const input = Uint8Array.from({ length }, (_, i) => i * 31 + (i >>> 8));
  bytes().set(input, p);
  const view = new DataView(input.buffer);
  for (const fn of ["capture", "copyHistory"]) {
    let checksum = 0;
    for (let i = 0; i < length / 16; i++)
      checksum += view.getUint32(i * 16 + 8, true);
    assert.equal(e[fn](p, length / 16), checksum | 0);
    e.__collect();
    for (let slot = 0; slot < 64; slot++) {
      const record = e.__record(slot);
      const index = fn === "capture" ? slot : slot & 31;
      const period = fn === "capture" ? 64 : 32;
      const last = index + Math.floor((128 - index) / period) * period;
      const want =
        fn === "copyHistory" && slot < 32
          ? new Uint8Array(16)
          : input.subarray(16 * last, 16 * last + 16);
      const ptr =
        variant === "boxed"
          ? new DataView(e.memory.buffer).getUint32(record + 4, true)
          : record + 16;
      assert.deepEqual(bytes().slice(ptr, ptr + 16), want);
    }
  }
  e.__unpin(p - 1);
}
