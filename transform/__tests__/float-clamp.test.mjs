import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseFloatNarrow, lowerFloatClamp } from "../lib/float-clamp.js";
import { FloatComparisons, lowerNaNMask } from "../lib/float-compare.js";
import { eliminateFloatRounding } from "../lib/float-rounding.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const opaqueRange = m.if(m.local.get(0, b.i32), m.nop(), m.unreachable());
const opaqueFunction = m.addFunction("opaqueRange", b.i32, b.none, [], opaqueRange);
new FloatComparisons(m, { ranges: true }).runFunction(opaqueFunction);
assert.equal(b.getFunctionInfo(opaqueFunction).body, opaqueRange);
m.addGlobal("nanReads", b.i32, true, m.i32.const(0));
for (const [width, output, complement] of [[32, 64, false], [64, 80, false], [32, 96, true]]) {
  const read = m.block(null, [
    m.global.set("nanReads", m.i32.add(m.global.get("nanReads", b.i32), m.i32.const(1))),
    m.v128.load(0, 1, m.i32.const(32)),
  ], b.v128);
  const f32Magnitude = () => m.v128.and(read, m.i32x4.splat(m.i32.const(0x7fffffff)));
  const f32Infinity = () => m.i32x4.splat(m.i32.const(0x7f800000));
  const comparison = width === 32
    ? (complement ? m.i32x4.le_u : m.i32x4.gt_u)(f32Magnitude(), f32Infinity())
    : m.i64x2.lt_s(m.i64x2.splat(m.i64.const(0x7ff0000000000000n)),
      m.v128.and(read, m.i64x2.splat(m.i64.const(0x7fffffffffffffffn))));
  const name = complement ? "ordered32" : `nan${width}`;
  const fn = m.addFunction(name, b.none, b.i32, [], m.i32.const(0));
  const result = lowerNaNMask(m, comparison, fn, "2");
  assert.equal(b.getExpressionInfo(result).op, complement ? b.EqVecF32x4 : width === 32 ? b.NeVecF32x4 : b.NeVecF64x2);
  b.Function.setBody(fn, m.block(null, [
    m.global.set("nanReads", m.i32.const(0)),
    m.v128.store(0, 1, m.i32.const(output), result),
    m.global.get("nanReads", b.i32),
  ], b.i32));
  m.addFunctionExport(name, name);
}
const input = () => m.v128.load(0, 1, m.i32.const(0));
const broadcast = value => m.f32x4.splat(m.f32.const(value));

for (const [name, bias, upper] of [["plain", 0, 1], ["biased", 0.125, 2], ["subnormal", 0, 2 ** -149]]) {
  const value = bias ? m.f32x4.add(broadcast(bias), input()) : input();
  const original = m.f32x4.min(broadcast(upper), m.f32x4.max(broadcast(0), value));
  const lowered = lowerFloatClamp(m, original);
  assert.notEqual(lowered, original, name);
  assert.equal(b.getExpressionInfo(lowered).op, bias ? b.PMinVecF32x4 : b.AddVecF32x4, name);
  m.addFunction(name, b.none, b.none, [], m.v128.store(0, 1, m.i32.const(16), lowered));
  m.addFunctionExport(name, name);
}
const negativeZero = m.f32x4.min(m.f32x4.max(input(), broadcast(-0)), broadcast(1));
const variableBound = m.f32x4.min(m.f32x4.max(input(), broadcast(0)), input());
for (const original of [negativeZero, variableBound]) assert.equal(lowerFloatClamp(m, original), original);

assert.ok(m.validate());
const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
m.dispose();
const view = new DataView(api.memory.buffer);
for (const [lane, bits] of [0x7f800000, 0x7f800001, 0xff800000, 0xffc12345].entries())
  view.setUint32(32 + lane * 4, bits, true);
assert.equal(api.nan32(), 1);
assert.deepEqual(Array.from({ length: 4 }, (_, i) => view.getInt32(64 + 4 * i, true)), [0, -1, 0, -1]);
assert.equal(api.ordered32(), 1);
assert.deepEqual(Array.from({ length: 4 }, (_, i) => view.getInt32(96 + 4 * i, true)), [-1, 0, -1, 0]);
view.setBigUint64(32, 0xfff0000000000001n, true);
view.setBigUint64(40, 0x7ff0000000000000n, true);
assert.equal(api.nan64(), 1);
assert.deepEqual([view.getBigInt64(80, true), view.getBigInt64(88, true)], [-1n, 0n]);
const edges = [
  0, 0x80000000, 1, 0x80000001, 0x007fffff, 0x807fffff,
  0x3f7fffff, 0x3f800000, 0x3f800001, 0xbe000000,
  0x7f800000, 0xff800000, 0x7f800001, 0xff800001,
  0x7fc00000, 0xffc00000, 0x7fc12345, 0xffc54321,
];
let state = 0x2c9277b5;
for (let i = 0; i < 16384; i++) {
  for (let lane = 0; lane < 4; lane++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    view.setUint32(4 * lane, edges[4 * i + lane] ?? state, true);
  }
  for (const [name, bias, upper] of [["plain", 0, 1], ["biased", 0.125, 2], ["subnormal", 0, 2 ** -149]]) {
    api[name]();
    for (let lane = 0; lane < 4; lane++) {
      const value = view.getFloat32(4 * lane, true);
      const expected = Math.min(Math.max(Math.fround(value + bias), 0), upper);
      const result = view.getUint32(16 + 4 * lane, true);
      if (Number.isNaN(expected)) {
        assert.equal(result & 0x7fc00000, 0x7fc00000, `${name} quiet NaN`);
        if ((view.getUint32(4 * lane, true) & 0x7fffffff) === 0x7fc00000)
          assert.equal(result & 0x7fffffff, 0x7fc00000, `${name} canonical NaN`);
      } else {
        assert.ok(Object.is(view.getFloat32(16 + 4 * lane, true), expected), `${name} ${value}`);
      }
    }
  }
}
console.log("Float clamps preserved rounded lane values, signed zero, and NaN semantics.");

const wasm = new b.Module();
wasm.setFeatures(b.Features.SIMD128);
wasm.setMemory(1, 1, "memory");
for (const width of [32, 64]) {
  const type = width === 32 ? b.f32 : b.f64;
  const scalar = width === 32 ? wasm.f32 : wasm.f64;
  const vector = width === 32 ? wasm.f32x4 : wasm.f64x2;
  const load = offset => wasm.v128.load(offset, 1, wasm.i32.const(0));
  const vectorDiff = () => vector.neg(vector.sub(vector.ceil(load(0)), vector.floor(load(16))));
  const redundant = vector.trunc(vectorDiff());
  assert.notEqual(eliminateFloatRounding(wasm, redundant), redundant);
  const fractional = vector.trunc(vector.div(vector.floor(load(0)), vector.ceil(load(16))));
  assert.equal(eliminateFloatRounding(wasm, fractional), fractional);
  wasm.addFunction(`vector${width}`, b.none, b.none, [], wasm.block(null, [
    wasm.v128.store(32, 1, wasm.i32.const(0), vector.trunc(vectorDiff())),
    wasm.v128.store(48, 1, wasm.i32.const(0), eliminateFloatRounding(wasm, vector.trunc(vectorDiff()))),
  ]));
  wasm.addFunctionExport(`vector${width}`, `vector${width}`);
  wasm.addFunctionImport(`input${width}`, "env", "input", b.none, type);
  const call = wasm.call(`input${width}`, [], type);
  const rounded = scalar.ceil(scalar.trunc(call));
  const reduced = eliminateFloatRounding(wasm, rounded);
  assert.notEqual(reduced, rounded);
  wasm.addFunction(`scalar${width}`, b.none, type, [], reduced);
  wasm.addFunctionExport(`scalar${width}`, `scalar${width}`);
}
assert.ok(wasm.validate());
let calls = 0;
const { instance: { exports: rounded } } = await WebAssembly.instantiate(wasm.emitBinary(), {
  env: { input() { ++calls; return -0.5; } },
});
wasm.dispose();
const grid = new DataView(rounded.memory.buffer);
for (const width of [32, 64]) {
  const values = [0, -0, 0.5, -0.5, 1, -1, 2 ** (width === 32 ? -149 : -1074),
    2 ** (width === 32 ? 24 : 53), 2 ** (width === 32 ? 127 : 1023), Infinity, -Infinity, NaN];
  const bytes = width / 8;
  const lanes = 16 / bytes;
  for (const a of values) for (const d of values) {
    for (let i = 0; i < lanes; ++i) {
      grid[`setFloat${width}`](i * bytes, i & 1 ? d : a, true);
      grid[`setFloat${width}`](16 + i * bytes, i & 1 ? a : d, true);
    }
    rounded[`vector${width}`]();
    for (let i = 0; i < lanes; ++i) {
      const get = offset => grid[`getFloat${width}`](offset + i * bytes, true);
      assert.equal(get(48), get(32), `FP${width} ${a} ${d} lane ${i}`);
    }
  }
  calls = 0;
  assert.equal(rounded[`scalar${width}`](), -0);
  assert.equal(calls, 1);
}
console.log("Removing rounding after integral arithmetic preserves signed zeros, NaNs, and operand evaluation.");

const pack = new b.Module();
pack.setFeatures(b.Features.SIMD128);
const vector = () => pack.local.get(0, b.v128);
const zero = () => pack.f32x4.splat(pack.f32.const(0));
const clamp = bound => pack.f32x4.max(zero(), pack.f32x4.min(pack.f32x4.splat(pack.f32.const(bound)), vector()));
const convert = value => pack.i32x4.trunc_sat_f32x4_u(value);
const half = (a, c) => pack.i16x8.narrow_i32x4_u(a, c);
const bytes = (a, c) => pack.i8x16.narrow_i16x8_u(a, c);
const upper = () => convert(pack.f32x4.ceil(clamp(255)));
const packed = bytes(half(upper(), upper()), half(upper(), upper()));
const fused = fuseFloatNarrow(pack, packed);
assert.notEqual(fused, packed);
const inner = b.getExpressionInfo(b.getExpressionInfo(fused).left);
assert.equal(inner.op, b.NarrowSVecI32x4ToVecI16x8);
const roundedCode = b.getExpressionInfo(inner.left);
assert.equal(roundedCode.op, b.TruncSatSVecF32x4ToVecI32x4);
assert.equal(b.getExpressionInfo(roundedCode.value).op, b.CeilVecF32x4);
const unchecked = () => convert(vector());
const mixed = bytes(half(upper(), unchecked()), half(unchecked(), unchecked()));
assert.equal(fuseFloatNarrow(pack, mixed), mixed, "unclamped unsigned intermediate can set the i16 sign bit");
assert.equal(fuseFloatNarrow(pack, mixed, { kind: "bits" }), mixed, "bit packing needs the same signedness proof");
const unbounded = half(unchecked(), unchecked());
assert.equal(fuseFloatNarrow(pack, unbounded, { kind: "bits" }), unbounded);
const gather = fuseFloatNarrow(pack, packed, { kind: "bits" });
assert.equal(b.getExpressionId(gather), b.SIMDShuffleId);
const ceilPack = b.getExpressionInfo(fuseFloatNarrow(pack, packed, { kind: "bits", nearestBytesOnly: true }));
assert.equal(ceilPack.op, b.NarrowUVecI16x8ToVecI8x16, "the tuned profile only handles nearest-even byte packs");
const withoutRelaxed = b.getExpressionInfo(fuseFloatNarrow(pack, packed, { kind: "relaxed" }));
assert.equal(b.getExpressionInfo(b.getExpressionInfo(withoutRelaxed.left).left).op,
  b.TruncSatSVecF32x4ToVecI32x4, "the bounded conversion must respect the Wasm feature set");
for (const invalidUpper of [254, 254.5, 4096]) {
  const bound = () => convert(clamp(invalidUpper));
  const original = bytes(half(bound(), bound()), half(bound(), bound()));
  assert.equal(fuseFloatNarrow(pack, original), original);
}
pack.addFunction("pixel", b.v128, b.v128, [], fused);
const lower16 = () => pack.f32x4.max(vector(), pack.f32x4.splat(pack.f32.const(-32768)));
const upper16 = () => pack.f32x4.min(vector(), pack.f32x4.splat(pack.f32.const(32767)));
const signedCodes = value => pack.i32x4.trunc_sat_f32x4_s(value);
const signedPair = (a, c) => pack.i16x8.narrow_i32x4_s(a, c);
const pcm = signedPair(signedCodes(lower16()), signedCodes(upper16()));
const fusedPCM = fuseFloatNarrow(pack, pcm);
assert.notEqual(pcm, fusedPCM, "remove either endpoint of a signed clamp");
for (const side of ["left", "right"]) {
  const code = b.getExpressionInfo(b.getExpressionInfo(fusedPCM)[side]);
  assert.equal(b.getExpressionInfo(code.value).id, b.LocalGetId);
}
pack.addFunction("pcm", b.v128, b.v128, [], fusedPCM);
const unsignedPCM = signedPair(convert(lower16()), convert(upper16()));
assert.equal(fuseFloatNarrow(pack, unsignedPCM), unsignedPCM, "unsigned conversion already erased negative inputs");
const signedByteCodes = () => signedCodes(pack.f32x4.min(vector(), pack.f32x4.splat(pack.f32.const(127))));
const unsignedHalves = () => half(signedByteCodes(), signedByteCodes());
const mixedBytePack = pack.i8x16.narrow_i16x8_s(unsignedHalves(), unsignedHalves());
assert.equal(fuseFloatNarrow(pack, mixedBytePack), mixedBytePack, "unsigned intermediate already erased negative inputs");

const splat = x => pack.f32x4.splat(pack.f32.const(x));
const affine = (scale, bias) => convert(pack.f32x4.nearest(
  pack.f32x4.add(pack.f32x4.mul(clamp(1), splat(scale)), splat(bias))));
for (const [scale, bias, folds] of [
  [256, -0.25, true],
  [-256, 255, true],
  [255, 1, false],
  [254, 0, false],
  [0, 0, false],
  [Infinity, 0, false],
  [32768, 0, false],
]) {
  const two = () => half(affine(scale, bias), affine(scale, bias));
  const original = bytes(two(), two());
  const result = fuseFloatNarrow(pack, original);
  assert.equal(result !== original, folds, `${scale} × clamp(x) + ${bias}`);
  if (folds) {
    assert.match(b.emitText(result), /f32x4\.nearest/);
    assert.doesNotMatch(b.emitText(result), /f32x4\.(?:min|max)/);
  }
}
const wideUnsigned = () => convert(pack.f32x4.mul(clamp(1), splat(2 ** 31)));
const badDepth = half(wideUnsigned(), wideUnsigned());
assert.equal(fuseFloatNarrow(pack, badDepth), badDepth, "unsigned i32 codes must stay in signed i32 range");

pack.setMemory(1, 1, "memory");
const cases = [
  [false, false, false, true, 0],
  [false, true, false, true, 0],
  [false, false, true, false, 65535],
  [false, true, true, true, 0],
  [true, false, false, true, 0],
  [true, false, true, false, 32767],
  [true, true, true, true, -32768],
];
for (const [i, [signed, lowerFirst, upperFirst, changes]] of cases.entries()) {
  const code = () => {
    const low = splat(signed ? -32768 : 0);
    const high = splat(signed ? 32767 : 65535);
    const value = pack.v128.load(0, 1, pack.i32.const(0));
    const boundedBelow = lowerFirst ? pack.f32x4.pmax(low, value) : pack.f32x4.pmax(value, low);
    const clamped = upperFirst ? pack.f32x4.pmin(high, boundedBelow) : pack.f32x4.pmin(boundedBelow, high);
    return signed ? signedCodes(clamped) : convert(clamped);
  };
  const pair = signed ? signedPair : half;
  const original = pair(code(), code());
  const before = pair(code(), code());
  const rewritten = fuseFloatNarrow(pack, before);
  assert.equal(rewritten !== before, changes, `pseudo clamp ${i}`);
  const name = `pseudo${i}`;
  pack.addFunction(name, b.none, b.none, [], pack.block(null, [
    pack.v128.store(16, 1, pack.i32.const(0), original),
    pack.v128.store(32, 1, pack.i32.const(0), rewritten),
  ]));
  pack.addFunctionExport(name, name);
}
assert.ok(pack.validate());
const { instance: { exports: pseudo } } = await WebAssembly.instantiate(pack.emitBinary());
pack.dispose();
const samples = new DataView(pseudo.memory.buffer);
for (const [i, [signed, , , , nanCode]] of cases.entries()) {
  const read = signed ? "getInt16" : "getUint16";
  for (let first = 0; first < 4096; first += 4) {
    for (let lane = 0; lane < 4; ++lane) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      samples.setUint32(lane * 4, edges[first + lane] ?? state, true);
    }
    pseudo[`pseudo${i}`]();
    for (let lane = 0; lane < 8; ++lane) {
      const original = samples[read](16 + lane * 2, true);
      assert.equal(samples[read](32 + lane * 2, true), original, `pseudo clamp ${i}, lane ${lane}`);
      if (Number.isNaN(samples.getFloat32((lane % 4) * 4, true))) assert.equal(original, nanCode);
    }
  }
}
console.log("Float packing absorbs equivalent clamps and retains unproven unsigned narrowing.");
