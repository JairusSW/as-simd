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

assert.equal(encrypt(0n, expand(0n)), 0x5579c1387b228445n);
for (const profile of ["plain", "hand", "default", "x64"]) {
  const load = async (name) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(
      readFileSync("build/corpora/nibble-gates/" + name + ".wasm"),
    );
    api.memory.grow(1);
    return api;
  };
  const substitution = await load(profile);
  const bytes = new Uint8Array(substitution.memory.buffer);
  for (let i = 0; i < 256; i++) bytes[i] = i;
  substitution.presentSubstitution(301, 0, 16);
  for (let i = 0; i < 256; i++)
    assert.equal(bytes[301 + i], sbox[i & 15] | (sbox[i >> 4] << 4));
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
console.log(
  "All substitutions and complete PRESENT-80 bulk encryptions passed the independent oracle.",
);
