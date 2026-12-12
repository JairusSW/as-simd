import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { VectorMapFusion } from "../lib/map-fusion.js";

const previous = process.env.AS_SIMD_MAP_OUTPUTS;
const previousForward = process.env.AS_SIMD_MAP_FORWARD;
process.env.AS_SIMD_MAP_FORWARD = "0";
try {
  for (const [operation, temporary, liveOut, pipeline] of [
    ["shl", false, false], ["shr_s", false, false], ["shr_u", false, false],
    ["shr_u", true, false], ["shr_u", true, true],
    ["shr_u", true, false, true],
  ]) {
    process.env.AS_SIMD_MAP_OUTPUTS = pipeline ? "words-pipeline-index" : "word-gather";
    const m = new b.Module();
    m.setFeatures(b.Features.SIMD128);
    m.setMemory(1, 1, "memory");
    const get = index => m.local.get(index, b.i32);
    const address = (pointer, index) =>
      m.i32.add(get(pointer), m.i32.shl(get(index), m.i32.const(4)));
    const load = index => m.v128.load(0, 1, address(2, index));
    const loop = (label, cursor, destination, value) => [
      m.local.set(cursor, m.i32.const(0)),
      m.loop(label, m.if(m.i32.lt_u(get(cursor), get(3)), m.block(null, [
        m.v128.store(0, 1, address(destination, cursor), value),
        m.local.set(cursor, m.i32.add(get(cursor), m.i32.const(1))),
        m.br(label),
      ]))),
    ];
    const hash = m.i64x2[operation](
      m.i64x2.mul(load(5), m.i64x2.splat(m.i64.const(0x9e3779b185ebca87n))),
      m.i32.const(-57),
    );
    const scratch = () => m.local.get(6, b.v128);
    let fingerprint = temporary ?
      m.v128.xor(m.local.tee(6, hash, b.v128), m.i64x2.shr_u(scratch(), m.i32.const(33))) : hash;
    if (pipeline) {
      // The left operand keeps the old definition across the right-hand write.
      fingerprint = m.i64x2.add(fingerprint, m.local.tee(6,
        m.i64x2.shr_u(scratch(), m.i32.const(29)), b.v128));
    }
    m.addFunction("run", b.createType([b.i32, b.i32, b.i32, b.i32]), b.none, [b.i32, b.i32, b.v128],
      m.block(null, [
        ...loop("preview", 4, 0, m.i8x16.add_saturate_u(load(4), m.i8x16.splat(m.i32.const(24)))),
        ...loop("fingerprint", 5, 1, fingerprint),
        ...(liveOut ? [m.v128.store(0, 1, m.i32.const(1049), scratch())] : []),
      ]));
    m.addFunctionExport("run", "run");
    const plain = m.emitBinary();
    const fusion = new VectorMapFusion(m);
    fusion.run();
    assert.equal(fusion.rewrites, liveOut ? 0 : 1, operation);
    assert.ok(m.validate(), operation);
    assert.equal(m.emitText().includes("(i64." + operation), !liveOut, operation);
    const instances = await Promise.all([plain, m.emitBinary()].map(async bytes =>
      (await WebAssembly.instantiate(bytes)).instance.exports));
    for (const [dst, hash, src, count] of [
      [259, 521, 7, 0], [259, 521, 7, 3], [259, 521, 7, 5],
      [7, 521, 7, 5], [259, 260, 7, 5], [259, 65535, 7, 5],
    ]) {
      const results = instances.map(({ memory, run }) => {
        const bytes = new Uint8Array(memory.buffer);
        for (let i = 0; i < 96; i++) bytes[src + i] = i * 97 + 225;
        try {
          run(dst, hash, src, count);
          return { bytes: bytes.slice(), trapped: false };
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          return { bytes: bytes.slice(), trapped: true };
        }
      });
      assert.deepEqual(results[1], results[0], operation);
    }
    m.dispose();
  }
} finally {
  if (previous === undefined) delete process.env.AS_SIMD_MAP_OUTPUTS;
  else process.env.AS_SIMD_MAP_OUTPUTS = previous;
  if (previousForward === undefined) delete process.env.AS_SIMD_MAP_FORWARD;
  else process.env.AS_SIMD_MAP_FORWARD = previousForward;
}
console.log("GP map schedules preserved shifts, aliases, partial writes and temporary definitions.");
