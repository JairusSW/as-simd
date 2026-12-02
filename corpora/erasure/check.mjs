import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function double(x) {
  return (x * 2) ^ (x >= 8 ? 19 : 0);
}
const variants = [];
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file));
  api.memory.grow(1);
  variants.push(api);
  const buf = new Uint8Array(api.memory.buffer);
  for (const blocks of [0, 1, 3, 4, 5, 17, 128]) {
    const size = 16 * blocks;
    const p = 33, q = p + size + 7, dst = q + size + 3;
    const a = new Uint8Array(size), b = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      a[i] = i; b[i] = (i >>> 4) | ((i & 15) << 4);
      buf[p+i] = a[i] ^ b[i];
      buf[q+i] = a[i] ^ ((double(b[i] >>> 4) << 4) | double(b[i] & 15));
    }
    buf.fill(0xa5, dst-1, dst+2*size+1);
    api.recoverTwo(dst, p, q, blocks);
    assert.deepEqual(buf.slice(dst, dst+size), a);
    assert.deepEqual(buf.slice(dst+size, dst+2*size), b);
    assert.equal(buf[dst-1], 0xa5);
    assert.equal(buf[dst+2*size], 0xa5);
  }
}

const end = variants[0].memory.buffer.byteLength;
for (const n of [1, 4, 9]) {
  for (const [dst, p, q] of [
    [32, 33, 51], [39, 37, 38], [47, 47, 47],
    [end - 9, 1, 3], [1, end - 9, 3], [1, 3, end - 9],
    [end - 70, 1, 3], [9, 1, end - 75],
  ]) {
    const outcomes = variants.map((api) => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < 384; i++)
        bytes[i] = bytes[end - 384 + i] = 7 * i + 1;
      let trapped = false;
      try {
        api.recoverTwo(dst, p, q, n);
      } catch (e) {
        if (!(e instanceof WebAssembly.RuntimeError)) throw e;
        trapped = true;
      }
      return [trapped, bytes.slice(0, 384), bytes.slice(-384)];
    });
    for (const result of outcomes.slice(1)) assert.deepEqual(result, outcomes[0]);
  }
}
