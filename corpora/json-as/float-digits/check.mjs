import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, ...selected] = process.argv.slice(2);
assert.ok(dir && (selected.length === 0 || selected.length === 2), "usage: check.mjs DIR [CONTROL CANDIDATE]");
const names = selected.length ? selected : ["plain", "current", "gp", "mixed", "packed32", "layout"];
const hashes = new Set();
const variants = await Promise.all(names.map(async name => {
  const wasm = readFileSync(join(dir, "dtoa-" + name + ".wasm"));
  hashes.add(createHash("sha256").update(wasm).digest("hex"));
  const { instance } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const { memory, format } = instance.exports;
  const base = memory.grow(1) * 65536;
  return [name, value => {
    const length = format(base, value);
    return Buffer.from(memory.buffer, base, 2 * length).toString("utf16le");
  }, (value, available) => {
    const end = memory.buffer.byteLength;
    const view = new Uint8Array(memory.buffer, end - 64);
    view.fill(0xa5);
    let length;
    try {
      length = format(end - available, value);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
    }
    return { length, bytes: view.slice() };
  }];
}));

assert.equal(hashes.size, variants.length);

function check(value) {
  const expected = variants[0][1](value);
  assert.equal(Number(expected), value === 0 ? 0 : value, expected);
  for (const [name, format] of variants.slice(1)) {
    assert.equal(format(value), expected, name + " at " + value);
  }
}

for (const value of [0, -0, NaN, Infinity, -Infinity, Number.MIN_VALUE, Number.MAX_VALUE]) {
  check(value);
}
const bits = new DataView(new ArrayBuffer(8));
function fromBits(raw) {
  bits.setBigUint64(0, raw, true);
  return bits.getFloat64(0, true);
}
for (let exp = 0n; exp <= 2047n; exp++) {
  for (const sig of [0n, 1n, (1n << 51n) - 1n, 1n << 51n, (1n << 52n) - 1n]) {
    check(fromBits((exp << 52n) | sig));
    check(fromBits((1n << 63n) | (exp << 52n) | sig));
  }
}
let seed = 0xa25e30c71340c58bn;
for (let i = 0; i < 50000; i++) {
  seed = BigInt.asUintN(64, seed * 0x5851f42d4c957f2dn + 0x14057b7ef767814fn);
  check(fromBits(seed));
}
const [current, layout] = selected.length ? variants :
  ["current", "layout"].map(name => variants.find(([variant]) => variant === name));
for (const value of [-123.0123456789101, 98.01234567891013, 19.512341234, 100.5111111111112]) {
  for (let available = 16; available <= 56; available++) {
    assert.deepEqual(layout[2](value, available), current[2](value, available), value + " with " + available + " bytes");
  }
}
console.log("All binary64 formatter outputs matched across exponent boundaries and 50,000 random bit patterns.");
console.log("The two compared formatters wrote identical destination bytes, including partial writes before bounds traps.");
