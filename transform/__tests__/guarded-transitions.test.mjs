import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { GuardedTransitions } from "../lib/guarded-transitions.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const [dirty, next, input, error] = [0, 1, 2, 3];
const get = (index) => m.local.get(index, index < 2 ? b.i32 : b.v128);
const at = offset => m.i32.const(offset);
const test = v => m.i32.ne(m.i8x16.bitmask(v), at(0));
const bytes = offset => m.v128.load(offset, 1, at(0));
const splat = n => m.i8x16.splat(at(n));

function add(name, kind) {
  const gate = m.if(m.i32.and(m.local.tee(dirty,
    test(m.local.tee(input, bytes(0), b.v128)), b.i32),
    m.local.tee(next, test(bytes(16)), b.i32)), m.nop());
  const change = kind === "vector" ? [m.local.set(input, splat(255))]
    : kind === "test" ? [m.local.set(dirty, at(0))] : [];
  const sat = m.v128.or(get(error), m.i8x16.sub_saturate_u(get(input),
    m.v128.const(Array(16).fill(kind === "threshold" ? 64 : 127))));
  let carry = m.if(m.i32.and(get(dirty), m.i32.eqz(get(next))), sat, get(error));
  if (kind === "inverse" || kind === "mutation") {
    const onClean = kind === "inverse" ? sat
      : m.block(null, [m.local.set(next, at(1)), sat], b.v128);
    carry = m.if(get(next), get(error), onClean);
  }
  const body = m.block(null, [
    gate,
    ...change,
    m.local.set(error, carry),
    m.local.set(error, m.if(get(next), m.v128.or(get(error), splat(31)), get(error))),
    m.v128.store(32, 1, at(0), get(error)),
  ]);
  m.addFunction(name, b.none, b.none, [b.i32, b.i32, b.v128, b.v128], body);
  m.addFunctionExport(name, name);
}
const names = ["legal", "inverse", "mutation", "vector", "test", "threshold"];
for (const name of names) add(name, name);
const original = m.emitBinary();
const guard = new GuardedTransitions(m);
guard.run();
assert.equal(guard.rewrites, 2);
assert.ok(m.validate());
const baseline = new WebAssembly.Instance(new WebAssembly.Module(original)).exports;
const transformed = new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
m.dispose();
const reference = new Uint8Array(baseline.memory.buffer);
const actual = new Uint8Array(transformed.memory.buffer);
for (let value = 0; value < 256; value++) {
  for (const sign of [0, 128]) {
    for (let i = 0; i < 16; i++) actual[i] = value + 7 * i;
    actual.fill(sign, 16, 32);
    reference.set(actual.subarray(0, 32));
    for (const name of names) {
      baseline[name]();
      transformed[name]();
      assert.deepEqual(actual.subarray(32, 48), reference.subarray(32, 48));
    }
  }
}
console.log("Guarded carry fusion preserved layout, effects, and saturating thresholds.");
