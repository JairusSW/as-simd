import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseWrappingNarrow, packBoundedNarrow } from "../lib/wrapping-narrow.js";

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
