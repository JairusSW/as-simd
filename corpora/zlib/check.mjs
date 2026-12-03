import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const dir = "build/corpora/zlib/";
assert.match(
  readFileSync(dir + "encode-auto.wat", "utf8"),
  /i32x4\.dot_i16x8_s/,
);
const lengths = [
  0, 1, 15, 16, 17, 31, 32, 33, 5551, 5552, 5553, 65534, 65535, 65536, 131073,
];
for (const variant of [
  "plain",
  "off",
  "auto",
  "hand",
  "mixed",
  "pairs",
  "swar",
  "swar-off",
  "swar-hand",
  "indexed",
]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(
    readFileSync(dir + "encode-" + variant + ".wasm"),
    {
      env: {
        abort() {
          throw Error("AssemblyScript abort");
        },
      },
    },
  );
  const start =
      (api.__new
        ? api.__pin(api.__new(400000, 1))
        : api.memory.grow(6) * 65536) + 3,
    dst = start + 140001;
  const data = () => new Uint8Array(api.memory.buffer);
  for (const n of lengths) {
    const input = Buffer.from({ length: n });
    for (let j = 0; j < n; j++) input[j] = (j * 139 + (j >> 8)) & 255;
    data().set(input, start);
    const bytes = api.encode(dst, start, n);
    assert.deepEqual(inflateSync(data().slice(dst, dst + bytes)), input);
    for (const seed of [0, 1, 0xffffffff, 0x80000000]) {
      let a = seed,
        b = (seed ^ 0xaaaaaaaa) >>> 0;
      for (const v of input) {
        a = (a + v) >>> 0;
        b = (b + a) >>> 0;
      }
      assert.equal(
        BigInt.asUintN(
          64,
          api.update(start, start + n, seed, seed ^ 0xaaaaaaaa),
        ),
        BigInt(a) | (BigInt(b) << 32n),
      );
    }
  }
  assert.equal(api.update(start + 1, start, 3, 2), (2n << 32n) | 3n);
  assert.throws(
    () => api.update(data().length - 15, data().length + 1, 0, 0),
    WebAssembly.RuntimeError,
  );
}
console.log(
  "Inflated 15 complete zlib streams per build and verified wrapping and seeded prefix sums.",
);
