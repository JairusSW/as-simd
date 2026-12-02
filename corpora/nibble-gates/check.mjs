import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sbox = [12, 5, 6, 11, 9, 0, 10, 13, 3, 14, 15, 8, 4, 7, 1, 2];
function expand(key) {
  const keys = [key >> 16n];
  for (let r = 1; r <= 31; r++) {
    key = BigInt.asUintN(80, key << 61n) | (key >> 19n);
    key = (BigInt(sbox[Number(key >> 76n)]) << 76n) | BigInt.asUintN(76, key);
    key ^= BigInt(r) << 15n;
    keys.push(key >> 16n);
  }
  return keys;
}
function encrypt(state, keys) {
  for (let r = 0; r < 31; r++) {
    const x = state ^ keys[r];
    state = 0n;
    for (let i = 0; i < 64; i += 4) {
      const value = sbox[Number((x >> BigInt(i)) & 15n)];
      for (let j = 0; j < 4; j++) {
        const bit = i + j;
        state |=
          BigInt((value >> j) & 1) << BigInt(bit === 63 ? 63 : (bit * 16) % 63);
      }
    }
  }
  return state ^ keys[31];
}

const maxBlock = (1n << 64n) - 1n;
const maxKey = (1n << 80n) - 1n;
for (const [block, key, ciphertext] of [
  [0n, 0n, 0x5579c1387b228445n],
  [0n, maxKey, 0xe72c46c0f5945049n],
  [maxBlock, 0n, 0xa112ffc72f68417bn],
  [maxBlock, maxKey, 0x3333dcd3213210d2n],
])
  assert.equal(encrypt(block, expand(key)), ciphertext);
async function load(name) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(
    readFileSync("build/corpora/nibble-gates/" + name + ".wasm"),
  );
  api.memory.grow(1);
  return api;
}
for (const profile of [
  "plain",
  "hand",
  "default",
  "x64",
  "swar-plain",
  "swar-x64",
  "byte",
]) {
  const substitution = await load(profile);
  const bytes = new Uint8Array(substitution.memory.buffer);
  for (let i = 0; i < 256; i++) bytes[i] = i;
  substitution.presentSubstitution(301, 0, 16);
  for (let i = 0; i < 256; i++)
    assert.equal(bytes[301 + i], sbox[i & 15] | (sbox[i >> 4] << 4));
}
for (const profile of [
  "plain",
  "hand",
  "default",
  "x64",
  "shuffle",
  "hand-shuffle",
  "byte",
]) {
  const api = await load("cipher-" + profile);
  const view = new DataView(api.memory.buffer);
  for (const key of [0n, (1n << 80n) - 1n, 0x40efce0190769512ab27n]) {
    const keys = expand(key);
    keys.forEach((v, i) => view.setBigUint64(7 + 8 * i, v, true));
    const states = [0n, 0xffffffffffffffffn, 0xaabb09ccddee7120n, 1n];
    states.forEach((v, i) => view.setBigUint64(313 + 8 * i, v, true));
    api.encrypt(313, 313, 7, 2);
    states.forEach((v, i) =>
      assert.equal(view.getBigUint64(313 + 8 * i, true), encrypt(v, keys)),
    );
  }
}
for (const mode of ["plain", "hand", "default", "arm64"]) {
  const api = await load("key-" + mode);
  const view = new DataView(api.memory.buffer);
  for (const master of [0n, maxKey, 0x9a4416d0e506abde3124n]) {
    view.setUint16(11, Number(master & 65535n), true);
    view.setBigUint64(13, master >> 16n, true);
    view.setBigUint64(301, 0n, true);
    view.setBigUint64(309, maxBlock, true);
    api.encrypt80(331, 301, 11, 1);
    const keys = expand(master);
    for (let i = 0; i < keys.length; i++)
      assert.equal(view.getBigUint64(21 + i * 8, true), keys[i]);
    assert.equal(view.getBigUint64(331, true), encrypt(0n, keys));
    assert.equal(view.getBigUint64(339, true), encrypt(maxBlock, keys));
  }
}
const variants = await Promise.all(
  ["plain", "shuffle", "byte"].map((mode) => load("cipher-" + mode)),
);
const end = variants[0].memory.buffer.byteLength;
for (const [dst, src, keys, pairs] of [
  [13, 11, 3, 3],
  [11, 13, 3, 3],
  [19, 7, 11, 2],
  [end - 17, 1, 3, 2],
  [1, end - 19, 3, 2],
  [7, 17, end - 255, 2],
  [0xffffffff, 0xffffffff, 0xffffffff, 0],
]) {
  const outcomes = variants.map((api) => {
    const bytes = new Uint8Array(api.memory.buffer);
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = (i * 73 + (i >>> 5)) & 255;
    let trapped = false;
    try {
      api.encrypt(dst, src, keys, pairs);
    } catch (e) {
      if (!(e instanceof WebAssembly.RuntimeError)) throw e;
      trapped = true;
    }
    return [trapped, bytes.slice()];
  });
  for (const outcome of outcomes.slice(1))
    assert.deepEqual(outcome, outcomes[0]);
}
console.log(
  "All substitutions and complete PRESENT-80 bulk encryptions passed the independent oracle.",
);
