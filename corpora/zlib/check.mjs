import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import binaryen from "assemblyscript/binaryen";

const [directory, ...variants] = process.argv.slice(2);
const dir = (directory ?? "build/corpora/zlib") + "/";
if (!directory) {
  assert.match(readFileSync(dir + "encode-auto.wat", "utf8"), /i32x4\.dot_i16x8_s/);
}
const lengths = [
  0, 1, 15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129,
  5551, 5552, 5553, 65534, 65535, 65536, 131073,
];
for (const variant of variants.length ? variants : [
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
  "indexed-off",
  "indexed-hand",
]) {
  const module = readFileSync(dir + "encode-" + variant + ".wasm");
  if (variant.startsWith("swar") || variant.startsWith("indexed")) {
    const binary = binaryen.readBinary(module);
    binary.setFeatures(
      binaryen.Features.All &
        ~(binaryen.Features.SIMD128 | binaryen.Features.RelaxedSIMD),
    );
    assert.ok(binary.validate(), variant + " uses scalar instructions");
    binary.dispose();
  }
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(module, {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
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
  // Saturate the packed fields, including every possible position of the
  // trailing partial word. The reference uses exact integer arithmetic.
  for (let tail = 0; tail < 64; tail++) {
    const p = start + tail,
      n = 256 + tail;
    data().fill(255, p, p + n);
    const count = BigInt(n),
      seed = 0xfffffffdn;
    const sum = BigInt.asUintN(32, seed + 255n * count);
    const total = BigInt.asUintN(
      32,
      7n + count * seed + (255n * count * (count + 1n)) / 2n,
    );
    assert.equal(
      BigInt.asUintN(64, api.update(p, p + n, Number(seed), 7)),
      (total << 32n) | sum,
    );
  }
  // Isolate each byte's coefficient over two complete 64-byte groups.
  data().fill(0, start, start + 128);
  for (let position = 0; position < 128; position++) {
    data()[start + position] = 255;
    assert.equal(api.update(start, start + 128, 0, 0),
      (BigInt(255 * (128 - position)) << 32n) | 255n, `${variant}, byte ${position}`);
    data()[start + position] = 0;
  }
  assert.equal(api.update(start + 1, start, 3, 2), (2n << 32n) | 3n);
  assert.throws(
    () => api.update(data().length - 15, data().length + 1, 0, 0),
    WebAssembly.RuntimeError,
  );
}
console.log(
  "Inflated complete zlib streams and verified byte weights, wrapping, and seeded prefix sums.",
);
