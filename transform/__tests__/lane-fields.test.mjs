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

const { foldModularLanes, foldModularStores } = await import("../lib/modular-lanes.js");
const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const vec = i => m.local.get(i, b.v128);
for (const width of [8, 16, 32, 64]) {
  const lane = m[`i${width}x${128 / width}`];
  const splat = bits => lane.splat(width === 64 ? m.i64.const(BigInt(bits)) : m.i32.const(bits));
  const mask = () => splat(0x17);
  const aligned = () => lane.shl(vec(1), m.i32.const(width + 5));
  const sum = m.v128.and(lane.add(aligned(), vec(0)), mask());
  const difference = m.v128.and(lane.sub(vec(0), aligned()), mask());
  const rounded = m.v128.and(lane.sub(m.f32x4.add(vec(0), m.local.tee(1, aligned(), b.v128)), vec(1)), mask());
  for (const value of [sum, difference, rounded]) assert.notEqual(foldModularLanes(m, value), value);
  for (const value of [
    m.v128.and(lane.sub(aligned(), vec(0)), mask()),
    m.v128.and(lane.add(lane.shl(vec(1), m.i32.const(4)), vec(0)), mask()),
    m.v128.and(lane.add(lane.shl(m.v128.load(0, 1, m.i32.const(-16)), m.i32.const(5)), vec(0)), mask()),
    m.v128.and(lane.add(lane.shl(m.local.tee(1, vec(0), b.v128), m.i32.const(5)), vec(0)), mask()),
    m.v128.and(lane.sub(
      m.f32x4.add(m.local.tee(1, aligned(), b.v128), m.local.tee(1, vec(0), b.v128)), vec(1)), mask()),
  ]) assert.equal(foldModularLanes(m, value), value);
}
const i32 = m.i32x4;
for (const overwrite of [false, true]) {
  const set = m.local.set(1, i32.shl(vec(0), m.i32.const(12)));
  const ptr = overwrite ? m.block(null, [m.local.set(1, vec(0)), m.i32.const(0)], b.i32) : m.i32.const(0);
  const result = m.v128.and(i32.sub(m.f32x4.add(vec(0), vec(1)), vec(1)), i32.splat(m.i32.const(4095)));
  const store = m.v128.store(0, 1, ptr, result);
  assert.equal(foldModularStores(m, m.block(null, [set, store])), overwrite ? 0 : 1);
}
m.dispose();
console.log("SIMD modular masks remove redundant offsets and retain writes and trapping reads.");
