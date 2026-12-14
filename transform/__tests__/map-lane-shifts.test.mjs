import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { VectorMapFusion } from "../lib/map-fusion.js";

const previous = ["AS_SIMD_MAP_OUTPUTS", "AS_SIMD_MAP_FORWARD", "AS_SIMD_TARGET",
  "AS_SIMD_ENGINE", "AS_SIMD_MAP_WORD_PIPELINE", "AS_SIMD_MAP_RUNTIME_INPUTS",
  "AS_SIMD_MAP_ROTATES", "AS_SIMD_MIXED_BYTE_ROTATES"].map(name => [name, process.env[name]]);
process.env.AS_SIMD_MAP_FORWARD = "0";
try {
  for (const [operation, temporary, liveOut, pipeline, multipleSources, partialSeed] of [
    ["shl", false, false], ["shr_s", false, false], ["shr_u", false, false],
    ["shr_u", true, false], ["shr_u", true, true],
    ["shr_u", true, false, true],
    ["shr_u", true, false, true, true],
    ["shr_u", true, false, true, true, "shared"],
    ["shr_u", true, false, true, true, "short"],
    ["shr_u", true, false, true, true, "mixed"],
    ["shr_u", true, false, true, true, "automatic"],
    ["rotl", true, false, false, false, "runtime"],
    ["rotl", true, false, false, false, "cursor"],
    ["rotr", true, false, false, false, "bytes"],
    ["rotr", true, false, true, true, "bytes-seed"],
  ]) {
    const automatic = partialSeed === "automatic";
    const short = partialSeed === "short";
    const runtime = partialSeed === "runtime" || partialSeed === "cursor";
    const bytes = partialSeed === "bytes" || partialSeed === "bytes-seed";
    process.env.AS_SIMD_MIXED_BYTE_ROTATES = bytes ? "1" : "0";
    const admissible = !liveOut && partialSeed !== "cursor";
    process.env.AS_SIMD_MAP_RUNTIME_INPUTS = runtime ? "1" : "0";
    process.env.AS_SIMD_MAP_ROTATES = runtime ? "1" : "0";
    if (automatic) {
      delete process.env.AS_SIMD_MAP_OUTPUTS;
      delete process.env.AS_SIMD_MAP_WORD_PIPELINE;
      process.env.AS_SIMD_TARGET = "x64";
      process.env.AS_SIMD_ENGINE = "v8";
    } else {
      process.env.AS_SIMD_MAP_OUTPUTS = short ? "words-pipeline-vector2" : multipleSources ? "words-pipeline-vector" :
        pipeline ? "words-pipeline-index" : "word-gather";
    }
    const m = new b.Module();
    m.setFeatures(b.Features.SIMD128);
    m.setMemory(1, 1, "memory");
    const get = index => m.local.get(index, b.i32);
    const address = (pointer, index) =>
      m.i32.add(get(pointer), m.i32.shl(get(index), m.i32.const(4)));
    const extraSources = automatic ? [4, 5] : multipleSources ? [4, 5, 6] : [];
    const previewCursor = (runtime ? 5 : 4) + extraSources.length;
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
    const pair = () => m.v128.xor(load(hashCursor, 6), load(hashCursor, 5));
    const seed = automatic
      ? m.i64x2.sub(load(hashCursor), m.i64x2.mul(m.v128.xor(load(hashCursor, 5), load(hashCursor, 4)),
        m.i64x2.splat(m.i64.const(73))))
      : partialSeed && !runtime && multipleSources
      ? m.i64x2.sub(load(hashCursor, 4), m.i64x2.add(
        m.i64x2.mul(pair(), m.i64x2.splat(m.i64.const(73))), load(hashCursor)))
      : multipleSources
      ? m.i64x2.sub(pair(),
        m.i64x2.add(load(hashCursor, 4), load(hashCursor)))
      : load(hashCursor);
    const previewSources = partialSeed === "mixed" ? extraSources.slice(1) : extraSources;
    const preview = previewSources.reduce((left, source) => m.i8x16.add(left, load(previewCursor, source)),
      load(previewCursor));
    const scratch = () => m.local.get(scratchIndex, b.v128);
    const product = m.i64x2.mul(seed, m.i64x2.splat(m.i64.const(0x9e3779b185ebca87n)));
    const count = () => get(partialSeed === "cursor" ? previewCursor : 4);
    const hash = runtime ? m.v128.or(
      m.i64x2.shl(m.local.tee(scratchIndex, product, b.v128), count()),
      m.i64x2.shr_u(scratch(), m.i32.sub(m.i32.const(64), count())),
    ) : bytes ? m.i8x16.shuffle(m.local.tee(scratchIndex, product, b.v128), scratch(),
      [5, 6, 7, 0, 1, 2, 3, 4, 10, 11, 12, 13, 14, 15, 8, 9]) :
      m.i64x2[operation](product, m.i32.const(-57));
    let fingerprint = temporary ?
      m.v128.xor(m.local.tee(scratchIndex, hash, b.v128), m.i64x2.shr_u(scratch(), m.i32.const(33))) : hash;
    if (pipeline) {
      // The left operand keeps the old definition across the right-hand write.
      fingerprint = m.i64x2.add(fingerprint, m.local.tee(scratchIndex,
        m.i64x2.shr_u(scratch(), m.i32.const(29)), b.v128));
    }
    m.addFunction("run", b.createType(Array(previewCursor).fill(b.i32)), b.none, [b.i32, b.i32, b.v128],
      m.block(null, [
        ...loop("preview", previewCursor, 0, m.i8x16.add_saturate_u(preview, m.i8x16.splat(runtime ? get(4) : m.i32.const(24)))),
        ...loop("fingerprint", hashCursor, 1, fingerprint),
        ...(liveOut ? [m.v128.store(0, 1, m.i32.const(1049), scratch())] : []),
      ]));
    m.addFunctionExport("run", "run");
    const plain = m.emitBinary();
    const fusion = new VectorMapFusion(m, automatic);
    fusion.run();
    assert.equal(fusion.rewrites, admissible ? 1 : 0, partialSeed || operation);
    assert.ok(m.validate(), operation);
    const text = m.emitText();
    assert.equal(text.includes("(i64." + operation), admissible, partialSeed || operation);
    if (multipleSources) {
      const group = text.split("(loop $preview-as-simd-outputs-group")[1]
        .split("(loop $preview-as-simd-outputs-tail")[0];
      const mixed = partialSeed === "mixed";
      assert.equal((group.match(/\(v128\.load/g) ?? []).length, short ? 8 : mixed || automatic ? 12 : 16);
      assert.equal((group.match(/\(i64x2\.extract_lane/g) ?? []).length,
        short ? 12 : mixed || automatic ? 16 : partialSeed ? 24 : 8);
      assert.equal((group.match(/\(i64\.load/g) ?? []).length, mixed ? 8 : 0);
    }
    const instances = await Promise.all([plain, m.emitBinary()].map(async bytes =>
      (await WebAssembly.instantiate(bytes)).instance.exports));
    for (const [dst, hash, src, count] of [
      [259, 521, 7, 0], [259, 521, 7, 3], [259, 521, 7, 5],
      [7, 521, 7, 5], [259, 260, 7, 5], [259, 65535, 7, 5],
      [2049, 521, 7, 7], [259, 521, 65505, 5],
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
          const inputs = runtime ? [dst - 259] : [2048, 4096, 8192].slice(0, extraSources.length);
          run(dst, hash, src, count, ...inputs);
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
  for (const [name, value] of previous) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}
console.log("GP map schedules preserved shifts, aliases, partial writes and temporary definitions.");
