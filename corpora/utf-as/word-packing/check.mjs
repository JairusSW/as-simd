import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const root = "build/corpora/utf-word-packing/";
const mods = await Promise.all(
  ["installed-0", "installed-1", "pair"].map(async (mode) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(root + mode + ".wasm"), {
      env: {
        abort() {
          throw Error("abort");
        },
      },
    });
    const base = api.memory.grow(1) * 65536;
    return { api, base };
  }),
);
for (const decode of [true, false])
  for (const n of [0, 1, 7, 8, 15, 16, 17, 31, 32, 65]) {
    for (const [src, dst] of [
      [17, 144],
      [17, 17],
      [17, 20],
      [21, 17],
      [17, 65531],
      [65521, 17],
    ]) {
      for (const event of [0, 3, 15, 32, 256]) {
        const runs = mods.map(({ api, base }) => {
          const bytes = new Uint8Array(api.memory.buffer, base, 65536);
          bytes.fill(32);
          for (let i = 0; i < n; i++) {
            const j = src + (decode ? i : 2 * i);
            if (j < 65536) bytes[j] = i === event ? 0xe7 : 65 + (i % 26);
            if (!decode && j + 1 < 65536) bytes[j + 1] = i === event ? 0xd8 : 0;
          }
          let result;
          try {
            result = (decode ? api.utf8_to_utf16le : api.utf16le_to_utf8)(
              base + src,
              n,
              base + dst,
            );
          } catch (e) {
            assert.ok(e instanceof WebAssembly.RuntimeError);
            result = "trap";
          }
          return [result, bytes.slice()];
        });
        for (const other of runs.slice(1))
          assert.deepEqual(
            other,
            runs[0],
            [decode, n, src, dst, event].join("/"),
          );
      }
    }
  }
console.log(
  "Word packing preserved both transcoder results, overlap and partial writes on traps.",
);
