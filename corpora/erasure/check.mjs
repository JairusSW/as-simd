import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function double(x) {
  return (x * 2) ^ (x >= 8 ? 19 : 0);
}
function multiplyByte(a, b) {
  let out = 0;
  for (; b; b >>>= 1) {
    if (b & 1) out ^= a;
    a = (a << 1) ^ (a & 128 ? 0x11d : 0);
  }
  return out;
}
const files = process.argv.slice(2);
const byteSymbols = files[0] === "--bytes";
if (byteSymbols) files.shift();
const boxed = files[0] === "--boxed";
if (boxed) files.shift();
assert.ok(files.length, "pass at least one decoder module");
const variants = [];
for (const file of files) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(file), {
    env: {
      abort() { throw new Error("AssemblyScript abort"); },
    },
  });
  const base = boxed ? api.__pin(api.__new(4 * 65536 + 49, 1)) : 0;
  if (!boxed) api.memory.grow(byteSymbols ? 5 : 1);
  variants.push(api);
  for (const blocks of [0, 1, 3, 4, 5, 7, 8, 9, 17, 31, 32, 33, byteSymbols ? 4096 : 128]) {
    const size = 16 * blocks;
    const buf = new Uint8Array(api.memory.buffer);
    const p = base + 33,
      q = p + size + 7,
      dst = q + size + 3;
    const a = new Uint8Array(size),
      b = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      a[i] = i;
      b[i] = byteSymbols ? i >>> 8 : (i >>> 4) | ((i & 15) << 4);
      buf[p + i] = a[i] ^ b[i];
      buf[q + i] =
        a[i] ^
        (byteSymbols
          ? multiplyByte(b[i], 92)
          : (double(b[i] >>> 4) << 4) | double(b[i] & 15));
    }
    buf.fill(0xa5, dst - 1, dst + 2 * size + 1);
    api.recoverTwo(dst, p, q, blocks);
    const result = new Uint8Array(api.memory.buffer);
    assert.deepEqual(result.slice(dst, dst + size), a);
    assert.deepEqual(result.slice(dst + size, dst + 2 * size), b);
    assert.equal(result[dst - 1], 0xa5);
    assert.equal(result[dst + 2 * size], 0xa5);
  }
  if (boxed) api.__unpin(base);
}

if (boxed) process.exit(0);

const end = variants[0].memory.buffer.byteLength;
for (const n of [1, 4, 9]) {
  for (const [dst, p, q] of [
    [32, 33, 51],
    [39, 37, 38],
    [47, 47, 47],
    [end - 9, 1, 3],
    [1, end - 9, 3],
    [1, 3, end - 9],
    [end - 70, 1, 3],
    [9, 1, end - 75],
    [end - 32 * n, 16, 16 + 16 * n],
    [end - 32 * n + 1, 16, 16 + 16 * n],
    [16, end - 16 * n, 64 + 32 * n],
    [16, end - 16 * n + 1, 64 + 32 * n],
    [16, 64 + 32 * n, 64 + 32 * n],
  ]) {
    const outcomes = variants.map((api) => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < 384; i++) bytes[i] = bytes[end - 384 + i] = 7 * i + 1;
      let trapped = false;
      try {
        api.recoverTwo(dst, p, q, n);
      } catch (e) {
        if (!(e instanceof WebAssembly.RuntimeError)) throw e;
        trapped = true;
      }
      return [trapped, bytes.slice(0, 384), bytes.slice(-384)];
    });
    for (const result of outcomes.slice(1))
      assert.deepEqual(result, outcomes[0]);
  }
}
