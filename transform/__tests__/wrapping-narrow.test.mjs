import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseNarrowMasks, fuseWrappingNarrow, packBoundedNarrow } from "../lib/wrapping-narrow.js";
import { fuseSignedPairAverage, packShiftedNarrow } from "../lib/shifted-narrow.js";

// Unsigned order also survives sign extension. A literal in the gap
// between its two ranges cannot be used as a narrow signed-lane limit.
for (const [op, sign, cutoff, narrow, expected] of [
  ["gt_s", "u", 200, "s", "gt_u"],
  ["lt_s", "s", -30, "s", "lt_s"],
  ["gt_u", "s", -6, "s", "gt_u"],
  ["gt_u", "s", 255, "s", undefined],
  ["gt_s", "u", 256, "s", undefined],
  ["eq", "s", 128, "s", undefined],
  ["eq", "s", -128, "s", "eq"],
  ["eq", "u", 128, "u", undefined],
]) {
  const half = part => `(i16x8.${op} (i16x8.extend_${part}_i8x16_${sign} (local.get 0)) (i16x8.splat (i32.const ${cutoff})))`;
  const wasm = b.parseText(`(module (func $mask (param v128) (result v128) (i8x16.narrow_i16x8_${narrow} ${half("low")} ${half("high")})))`);
  const { body } = b.getFunctionInfo(wasm.getFunction("mask"));
  const result = fuseNarrowMasks(wasm, body);
  if (expected) assert.match(b.emitText(result), new RegExp(`i8x16\\.${expected}\\b`));
  else assert.equal(result, body);
  wasm.dispose();
}

const twoBounds = b.parseText(`(module (func $mask (param v128) (result v128)
  (i8x16.narrow_i16x8_s
    (v128.and
      (i16x8.gt_u (i16x8.extend_low_i8x16_u (local.get 0)) (i16x8.splat (i32.const 50)))
      (i16x8.lt_u (i16x8.extend_low_i8x16_u (local.get 0)) (i16x8.splat (i32.const 140))))
    (v128.and
      (i16x8.gt_u (i16x8.extend_high_i8x16_u (local.get 0)) (i16x8.splat (i32.const 50)))
      (i16x8.lt_u (i16x8.extend_high_i8x16_u (local.get 0)) (i16x8.splat (i32.const 140)))))))`);
const packedMask = fuseNarrowMasks(twoBounds, b.getFunctionInfo(twoBounds.getFunction("mask")).body);
assert.match(b.emitText(packedMask), /i8x16\.gt_u/);
assert.match(b.emitText(packedMask), /i8x16\.lt_u/);
assert.doesNotMatch(b.emitText(packedMask), /narrow|extend/);
twoBounds.dispose();

const overwrittenMask = b.parseText(`(module (memory 1)
  (func $mask (param i32 v128) (result v128)
    (i8x16.narrow_i16x8_s
      (i16x8.gt_s
        (i16x8.extend_low_i8x16_s (local.get 1))
        (i16x8.extend_low_i8x16_s (local.tee 1 (v128.load (local.get 0)))))
      (i16x8.gt_s
        (i16x8.extend_high_i8x16_s (local.get 1))
        (i16x8.extend_high_i8x16_s (local.get 1))))))`);
const overwrittenBody = b.getFunctionInfo(overwrittenMask.getFunction("mask")).body;
assert.equal(fuseNarrowMasks(overwrittenMask, overwrittenBody), overwrittenBody);
overwrittenMask.dispose();

for (const live of [false, true]) {
  const narrow = `(i8x16.narrow_i16x8_s
    (i16x8.gt_s (i16x8.extend_low_i8x16_u (local.tee 1 (v128.load (local.get 0)))) (i16x8.splat (i32.const 200)))
    (i16x8.gt_s (i16x8.extend_high_i8x16_u (local.get 1)) (i16x8.splat (i32.const 200))))`;
  const expr = live ? `(v128.xor ${narrow} (local.get 1))` : narrow;
  const wasm = b.parseText(`(module (memory 1) (func $mask (param i32) (result v128) (local v128) ${expr}))`);
  const func = wasm.getFunction("mask");
  const { body } = b.getFunctionInfo(func);
  const candidate = live ? b.getExpressionInfo(body).left : body;
  const result = b.emitText(fuseNarrowMasks(wasm, candidate, func));
  assert.match(result, /i8x16\.gt_u/);
  assert.equal(result.includes("local.tee"), live);
  wasm.dispose();
}

// Exercise both narrowing widths, both shift kinds, and both saturation modes.
const shifted = new b.Module();
shifted.setFeatures(b.Features.SIMD128);
shifted.setMemory(1, 1, "memory");
const laneCases = [
  [8, shifted.i16x8, shifted.i8x16.narrow_i16x8_s, shifted.i8x16.narrow_i16x8_u],
  [16, shifted.i32x4, shifted.i16x8.narrow_i32x4_s, shifted.i16x8.narrow_i32x4_u],
];
for (const [width, wide, signedNarrow, unsignedNarrow] of laneCases) {
  const read = i => shifted.v128.load(i * 16, 1, shifted.i32.const(0));
  for (const [signed, narrow] of [[true, signedNarrow], [false, unsignedNarrow]]) {
    for (const [arithmetic, shift] of [[true, wide.shr_s], [false, wide.shr_u]]) {
      for (const distance of [width - 1, width, width + 1, 2 * width - 1, 3 * width, -1]) {
        const original = narrow(shift(read(0), shifted.i32.const(distance)), shift(read(1), shifted.i32.const(distance)));
        const reduced = packShiftedNarrow(shifted, original);
        const name = [width, signed, arithmetic, distance].join("/");
        assert.equal(reduced !== original, (distance & (2 * width - 1)) >= width, name);
        shifted.addFunction(name, b.none, b.none, [], shifted.block(null, [
          shifted.v128.store(32, 1, shifted.i32.const(0), original),
          shifted.v128.store(48, 1, shifted.i32.const(0), shifted.copyExpression(reduced)),
        ]));
        shifted.addFunctionExport(name, name);
      }
    }
  }
}
const saturatingDot = shifted.i16x8.narrow_i32x4_s(...[0, 16].map(offset => shifted.i32x4.shr_s(
  shifted.i32x4.dot_i16x8_s(shifted.v128.load(offset, 1, shifted.i32.const(0)), shifted.i16x8.splat(shifted.i32.const(-32768))),
  shifted.i32.const(15),
)));
assert.equal(fuseSignedPairAverage(shifted, 0, saturatingDot, false), saturatingDot);
for (const overwritten of [false, true]) {
  const local = () => shifted.local.get(0, b.v128);
  const scale = value => shifted.local.set(0, shifted.i16x8.splat(shifted.i32.const(value)));
  const factor = shifted.local.set(0, shifted.v128.const(Array.from({ length: 16 }, (_, i) => i & 1 ? 4 : 0)));
  const half = ptr => shifted.i32x4.shr_s(
    shifted.i32x4.dot_i16x8_s(shifted.v128.load(ptr, 1, shifted.i32.const(0)), local()),
    shifted.i32.const(11),
  );
  const mean = shifted.i16x8.narrow_i32x4_s(half(0), half(16));
  const func = shifted.addFunction("entry-" + overwritten, b.none, b.v128, [b.v128], shifted.block(null, [
    factor,
    ...(overwritten ? [scale(512)] : []),
    mean,
  ], b.v128));
  assert.equal(fuseSignedPairAverage(shifted, func, mean, false) === mean, overwritten);
}
assert.ok(shifted.validate());
const narrowApi = (await WebAssembly.instantiate(shifted.emitBinary())).instance.exports;
const narrowBytes = new Uint8Array(narrowApi.memory.buffer);
const narrowValues = new DataView(narrowApi.memory.buffer);
for (let i = 0; i < 258; ++i) {
  for (let j = 0; j < 8; ++j) {
    const value = i < 2 ? (i ? 0x80008000 : 0x7fff7fff) : Math.imul(i + j, 0x83bcbd97);
    narrowValues.setInt32(j * 4, value, true);
  }
  for (const [name, apply] of Object.entries(narrowApi)) {
    if (name === "memory") continue;
    apply();
    assert.deepEqual(narrowBytes.slice(32, 48), narrowBytes.slice(48, 64), name);
  }
}
shifted.dispose();

function build(optimize) {
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  const get = (i) => m.local.get(i, b.v128);
  const wide = m.i32x4;
  const mask = (bits) => wide.splat(m.i32.const(bits));
  const lo = wide.extend_low_i16x8_u;
  const hi = wide.extend_high_i16x8_u;
  const ptr = (i) => m.local.get(i, b.i32);

  let value = m.i16x8.narrow_i32x4_u(
    m.v128.and(
      wide.add(
        lo(
          m.local.tee(
            3,
            m.v128.load(0, 1, m.i32.add(ptr(1), m.i32.const(1))),
            b.v128,
          ),
        ),
        m.local.tee(4, mask(30000), b.v128),
      ),
      m.local.tee(5, mask(65535), b.v128),
    ),
    m.v128.and(wide.add(hi(get(3)), get(4)), get(5)),
  );
  if (optimize) {
    const rewritten = fuseWrappingNarrow(m, value);
    assert.notEqual(value, rewritten);
    value = rewritten;
  }
  m.addFunction(
    "apply",
    b.createType([b.i32, b.i32, b.i32]),
    b.none,
    [b.v128, b.v128, b.v128],
    m.block(null, [
      m.v128.store(0, 1, ptr(0), value),
      m.v128.store(16, 1, ptr(0), get(4)),
      m.v128.store(32, 1, ptr(0), get(5)),
    ]),
  );
  m.addFunctionExport("apply", "apply");

  if (optimize) {
    for (const [name, left, right, bits] of [
      [
        "wider mask",
        wide.sub(lo(get(3)), lo(get(4))),
        wide.sub(hi(get(3)), hi(get(4))),
        0x1ffff,
      ],
      [
        "operand order changed",
        wide.sub(lo(get(3)), lo(get(4))),
        wide.sub(hi(get(4)), hi(get(3))),
        65535,
      ],
      [
        "shift wraps at the destination width",
        wide.shl(lo(get(3)), m.i32.const(16)),
        wide.shl(hi(get(3)), m.i32.const(16)),
        65535,
      ],
      [
        "right shift with different extension signedness",
        wide.shr_u(wide.extend_low_i16x8_s(get(3)), m.i32.const(4)),
        wide.shr_u(hi(get(3)), m.i32.const(4)),
        65535,
      ],
      [
        "input written twice",
        wide.sub(
          lo(get(3)),
          lo(m.local.tee(3, m.v128.load(0, 1, ptr(2)), b.v128)),
        ),
        wide.sub(hi(get(3)), hi(get(3))),
        65535,
      ],
    ]) {
      const input = m.i16x8.narrow_i32x4_u(
        m.v128.and(left, mask(bits)),
        m.v128.and(right, mask(bits)),
      );
      assert.equal(fuseWrappingNarrow(m, input), input, name);
    }
  }
  if (optimize) {
    for (const [name, narrow, low, high] of [
      [
        "signed saturation of a zero-extended value",
        m.i16x8.narrow_i32x4_s,
        wide.shr_u(lo(get(3)), m.i32.const(0)),
        wide.shr_u(hi(get(3)), m.i32.const(0)),
      ],
      [
        "unsigned saturation of a sign-extended value",
        m.i16x8.narrow_i32x4_u,
        wide.shr_s(wide.extend_low_i16x8_s(get(3)), m.i32.const(3)),
        wide.shr_s(wide.extend_high_i16x8_s(get(3)), m.i32.const(3)),
      ],
      [
        "logical shift of a negative wide lane",
        m.i16x8.narrow_i32x4_s,
        wide.shr_u(wide.extend_low_i16x8_s(get(3)), m.i32.const(3)),
        wide.shr_u(wide.extend_high_i16x8_s(get(3)), m.i32.const(3)),
      ],
      [
        "different shift counts",
        m.i16x8.narrow_i32x4_u,
        wide.shr_u(lo(get(3)), m.i32.const(6)),
        wide.shr_u(hi(get(3)), m.i32.const(7)),
      ],
    ]) {
      const input = narrow(low, high);
      assert.equal(fuseWrappingNarrow(m, input), input, name);
    }
  }
  if (optimize) {
    const rotate = (value, index) => m.v128.or(
      wide.shl(m.local.tee(index, value, b.v128), m.i32.const(3)),
      wide.shr_u(get(index), m.i32.const(13)),
    );
    const rotated = m.i16x8.narrow_i32x4_u(
      m.v128.and(rotate(lo(get(1)), 2), mask(65535)),
      m.v128.and(rotate(hi(get(1)), 3), mask(65535)),
    );
    const live = m.addFunction("liveRotate", b.createType([b.i32, b.v128]), b.none,
      [b.v128, b.v128], m.block(null, [
        m.v128.store(0, 1, ptr(0), rotated),
        m.v128.store(16, 1, ptr(0), get(3)),
      ]));
    assert.equal(fuseWrappingNarrow(m, rotated, live), rotated, "live widened rotation");
    const clobbered = m.i16x8.narrow_i32x4_u(
      m.v128.and(wide.add(lo(get(1)), rotate(lo(get(2)), 1)), mask(65535)),
      m.v128.and(wide.add(hi(get(1)), rotate(hi(get(2)), 3)), mask(65535)),
    );
    const aliases = m.addFunction("clobberedRotate", b.createType([b.i32, b.v128, b.v128]),
      b.none, [b.v128], m.v128.store(0, 1, ptr(0), clobbered));
    assert.equal(fuseWrappingNarrow(m, clobbered, aliases), clobbered, "early rotate write overwrites an earlier input");
  }
  assert.equal(m.validate(), 1);
  const wasm = m.emitBinary();
  m.dispose();
  return new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
}

function run(optimize) {
  const api = build(optimize);
  const memory = new Uint8Array(api.memory.buffer);
  memory.set(Uint8Array.from({ length: 100 }, (_, i) => i * 19 + 3));
  api.apply(2, 0, 0);
  const bytes = memory.slice(0, 100);
  assert.throws(() => api.apply(2, 65530, 0), WebAssembly.RuntimeError);
  assert.deepEqual(memory.slice(0, 100), bytes);
  return bytes;
}
assert.deepEqual(run(true), run(false));
console.log(
  "Wrapping narrowing retained live vector assignments and rejected saturating or mismatched halves.",
);

function packed(mode) {
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  const ptr = index => m.local.get(index, b.i32);
  const local = () => m.local.get(3, b.v128);
  for (const width of [16, 32]) {
    const wide = width === 32 ? m.i32x4 : m.i16x8;
    const narrow = width === 32 ? m.i16x8.narrow_i32x4_u : m.i8x16.narrow_i16x8_u;
    const limit = 2 ** (width / 2);
    const masked = (p, mask) => m.v128.and(m.v128.load(0, 1, ptr(p)), wide.splat(m.i32.const(mask)));
    for (const repeat of [false, true]) {
      const name = `pack${width}_${repeat}`;
      const low = m.local.tee(3, masked(1, limit - 1), b.v128);
      const high = repeat ? local() : wide.shr_u(masked(2, limit * 4 - 1), m.i32.const(2));
      const value = narrow(low, high);
      const result = mode ? packBoundedNarrow(m, value, mode === "swizzle") : value;
      if (mode) assert.equal(b.getExpressionId(result),
        repeat && mode === "swizzle" ? b.BinaryId : b.SIMDShuffleId);
      m.addFunction(name, b.createType([b.i32, b.i32, b.i32]), b.none, [b.v128], m.block(null, [
        m.v128.store(0, 1, ptr(0), result),
        m.v128.store(16, 1, ptr(0), local()),
      ]));
      m.addFunctionExport(name, name);
    }
    const tooWide = narrow(masked(1, limit - 1), masked(2, limit));
    assert.equal(packBoundedNarrow(m, tooWide, false), tooWide);
  }
  assert.ok(m.validate());
  const api = new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
  m.dispose();
  return api;
}
const [plainPack, ...packs] = [null, "shuffle", "swizzle"].map(packed);
for (const name of Object.keys(plainPack).filter(key => key.startsWith("pack"))) {
  for (const [dst, left, right] of [[7, 9, 33], [31, 3, 39], [7, 2, 65533], [65516, 9, 33]]) {
    function snapshot(api) {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < 96; i++) bytes[i] = bytes[65535 - i] = (i * 37 + 21) & 255;
      let trap = false;
      try {
        api[name](dst, left, right);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trap = true;
      }
      return [trap, bytes.slice(0, 96), bytes.slice(-96)];
    }
    const expected = snapshot(plainPack);
    for (const api of packs) assert.deepEqual(snapshot(api), expected, name);
  }
}
console.log("Bounded packing matched independent and repeated lanes, live writes, overlap and traps.");
