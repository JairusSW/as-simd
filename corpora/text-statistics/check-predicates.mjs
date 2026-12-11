import assert from "node:assert/strict";
import binaryen from "assemblyscript/binaryen";
import { packedBytePredicate } from "../../transform/lib/packed-byte-predicates.js";

const wasm = new binaryen.Module();
const splat = byte => wasm.i64.const(BigInt.asIntN(64, BigInt(byte) * 0x0101010101010101n));
const load = offset => wasm.i64.load(offset, 1, wasm.i32.const(0));
const test = (offset, byte) => {
  const diff = () => wasm.i64.xor(load(offset), splat(byte));
  const carry = wasm.i64.add(wasm.i64.and(diff(), splat(127)), splat(127));
  return wasm.i64.and(wasm.i64.xor(wasm.i64.or(carry, diff()), splat(255)), splat(128));
};

assert.deepEqual(packedBytePredicate([test(0, 10), test(8, 10)]), new Set([10]));
for (const byte of [0, 1, 13, 44, 127, 128, 255]) {
  assert.deepEqual(packedBytePredicate([test(8, byte), test(0, byte)]), new Set([byte]));
}
assert.equal(packedBytePredicate([test(0, 10), test(8, 13)]), undefined);
assert.equal(packedBytePredicate([test(0, 10), test(0, 10)]), undefined);

for (const build of [
  offset => wasm.i64.add(load(offset), splat(1)),
  offset => wasm.i64.sub(load(offset), splat(1)),
  offset => wasm.i64.shr_u(load(offset), wasm.i64.const(4)),
  offset => wasm.i64.xor(load(offset), wasm.i64.const(128)),
  offset => wasm.i64.or(load(offset), load(offset ^ 8)),
  () => wasm.local.get(1, binaryen.i64),
]) {
  const mask = offset => wasm.i64.and(build(offset), splat(128));
  assert.equal(packedBytePredicate([mask(0), mask(8)]), undefined);
}
wasm.dispose();
console.log("Packed predicate proof matched byte equality and rejected mixed lanes, carries, and unresolved locals.");
