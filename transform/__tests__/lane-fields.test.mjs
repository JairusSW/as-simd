import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseLaneFields } from "../lib/lane-fields.js";

function build(rewrite) {
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  const ptr = i => m.local.get(i, b.i32);
  const v = i => m.local.get(i, b.v128);
  for (const [width, common, mask, down, up, unpack] of [
    [8, 0x3e, 0x0f, 4, 6, 2],
    [16, 0x0ffc, 0x00ff, 8, 6, 4],
    [32, 0x0ffffff0, 0x0000ff00, 16, 8, 4],
  ]) {
    const lane = { 8: m.i8x16, 16: m.i16x8, 32: m.i32x4 }[width];
    for (const live of [false, true]) {
      const name = `pack${width}${live ? "Live" : ""}`;
      const getShift = lane.shr_u(m.v128.load(0, 1, ptr(1)), m.i32.const(unpack + width));
      const saved = m.local.tee(2, m.v128.and(getShift, lane.splat(m.i32.const(common))), b.v128);
      const value = m.v128.or(lane.shl(m.v128.and(saved, lane.splat(m.i32.const(mask))), m.i32.const(up)),
        lane.shr_u(v(2), m.i32.const(down)));
      const store = m.v128.store(0, 1, ptr(0), value);
      const body = live ? m.block(null, [store, m.v128.store(16, 1, ptr(0), v(2))]) : store;
      const fn = m.addFunction(name, b.createType([b.i32, b.i32]), b.none, [b.v128], body);
      m.addFunctionExport(name, name);
      if (rewrite) {
        const folded = fuseLaneFields(m, fn, value);
        assert.equal(folded === value, live, name);
        b._BinaryenStoreSetValue(store, folded);
      }
    }
  }
  assert.equal(m.validate(), 1);
  const wasm = m.emitBinary();
  m.dispose();
  return new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
}

const original = build(false), folded = build(true);
for (const name of Object.keys(original)) {
  if (name === "memory") continue;
  const results = [original, folded].map(api => {
    const bytes = new Uint8Array(api.memory.buffer);
    for (let seed = 0; seed < 256; ++seed) {
      for (let i = 0; i < 16; ++i) bytes[63 + i] = (i * 41 + seed) & 255;
      api[name](256 + seed * 32, 63);
    }
    assert.throws(() => api[name](128, bytes.length - 15), WebAssembly.RuntimeError);
    assert.deepEqual(bytes.slice(128, 160), new Uint8Array(32));
    return bytes.slice(256, 256 + 8192);
  });
  assert.deepEqual(results[0], results[1], name);
}
console.log("Fused SIMD fields matched all widths and preserved live assignments and load traps.");
