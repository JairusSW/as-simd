import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { VectorMapFusion } from "../lib/map-fusion.js";

const previous = process.env.AS_SIMD_MAP_OUTPUTS;
const previousForward = process.env.AS_SIMD_MAP_FORWARD;
process.env.AS_SIMD_MAP_FORWARD = "0";
try {
  for (const [operation, temporary, liveOut, pipeline, multipleSources] of [
    ["shl", false, false], ["shr_s", false, false], ["shr_u", false, false],
    ["shr_u", true, false], ["shr_u", true, true],
    ["shr_u", true, false, true],
    ["shr_u", true, false, true, true],
  ]) {
    process.env.AS_SIMD_MAP_OUTPUTS = multipleSources ? "words-pipeline-vector" :
      pipeline ? "words-pipeline-index" : "word-gather";
    const m = new b.Module();
    m.setFeatures(b.Features.SIMD128);
    m.setMemory(1, 1, "memory");
    const get = index => m.local.get(index, b.i32);
    const address = (pointer, index) =>
      m.i32.add(get(pointer), m.i32.shl(get(index), m.i32.const(4)));
    const extraSources = multipleSources ? [4, 5, 6] : [];
    const previewCursor = 4 + extraSources.length;
    const hashCursor = previewCursor + 1;
    const scratchIndex = hashCursor + 1;
    const load = (index, pointer = 2) => m.v128.load(0, 1, address(pointer, index));
    const loop = (label, cursor, destination, value) => [
      m.local.set(cursor, m.i32.const(0)),
      m.loop(label, m.if(m.i32.lt_u(get(cursor), get(3)), m.block(null, [
        m.v128.store(0, 1, address(destination, cursor), value),
        m.local.set(cursor, m.i32.add(get(cursor), m.i32.const(1))),
        m.br(label),
      ]))),
    ];
    const seed = multipleSources
      ? m.i64x2.sub(m.v128.xor(load(hashCursor, 6), load(hashCursor, 5)),
        m.i64x2.add(load(hashCursor, 4), load(hashCursor)))
      : load(hashCursor);
    const preview = extraSources.reduce((left, source) => m.i8x16.add(left, load(previewCursor, source)),
      load(previewCursor));
    const hash = m.i64x2[operation](
      m.i64x2.mul(seed, m.i64x2.splat(m.i64.const(0x9e3779b185ebca87n))),
      m.i32.const(-57),
    );
    const scratch = () => m.local.get(scratchIndex, b.v128);
    let fingerprint = temporary ?
      m.v128.xor(m.local.tee(scratchIndex, hash, b.v128), m.i64x2.shr_u(scratch(), m.i32.const(33))) : hash;
    if (pipeline) {
      // The left operand keeps the old definition across the right-hand write.
      fingerprint = m.i64x2.add(fingerprint, m.local.tee(scratchIndex,
        m.i64x2.shr_u(scratch(), m.i32.const(29)), b.v128));
    }
    m.addFunction("run", b.createType(Array(previewCursor).fill(b.i32)), b.none, [b.i32, b.i32, b.v128],
      m.block(null, [
        ...loop("preview", previewCursor, 0, m.i8x16.add_saturate_u(preview, m.i8x16.splat(m.i32.const(24)))),
        ...loop("fingerprint", hashCursor, 1, fingerprint),
        ...(liveOut ? [m.v128.store(0, 1, m.i32.const(1049), scratch())] : []),
      ]));
    m.addFunctionExport("run", "run");
    const plain = m.emitBinary();
    const fusion = new VectorMapFusion(m);
    fusion.run();
    assert.equal(fusion.rewrites, liveOut ? 0 : 1, operation);
    assert.ok(m.validate(), operation);
    const text = m.emitText();
    assert.equal(text.includes("(i64." + operation), !liveOut, operation);
    if (multipleSources) {
      const group = text.split("(loop $preview-as-simd-outputs-group")[1]
        .split("(loop $preview-as-simd-outputs-tail")[0];
      assert.equal((group.match(/\(v128\.load/g) ?? []).length, 16);
      assert.equal((group.match(/\(i64x2\.extract_lane/g) ?? []).length, 8);
      assert.ok(!group.includes("(i64.load"));
    }
    const instances = await Promise.all([plain, m.emitBinary()].map(async bytes =>
      (await WebAssembly.instantiate(bytes)).instance.exports));
    for (const [dst, hash, src, count] of [
      [259, 521, 7, 0], [259, 521, 7, 3], [259, 521, 7, 5],
      [7, 521, 7, 5], [259, 260, 7, 5], [259, 65535, 7, 5],
    ]) {
      const results = instances.map(({ memory, run }) => {
        const bytes = new Uint8Array(memory.buffer);
        for (let i = 0; i < 96; i++) {
          bytes[src + i] = i * 97 + 225;
          if (multipleSources) {
            bytes[2048 + i] = i * 41 + 139;
            bytes[4096 + i] = i * 13 + 247;
            bytes[8192 + i] = i * 103 + 17;
          }
        }
        try {
          run(dst, hash, src, count, ...(multipleSources ? [2048, 4096, 8192] : []));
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
