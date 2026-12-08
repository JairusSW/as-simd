import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseWrappingNarrow } from "../lib/wrapping-narrow.js";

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
