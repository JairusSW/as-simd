import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { pairAlternatingRounds } from "../../transform/lib/alternating-rounds.js";

const profiles = await Promise.all(process.argv.slice(2).map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const memory = new Uint8Array(api.memory.buffer);
  return { api, file, page: memory.subarray(memory.length - 65536) };
}));
const input = Uint8Array.from({ length: 65536 }, (_, i) => (i * 27 + (i >> 4)) % 251);
for (const [src, dst] of [
  [33, 33], [33, 37], [37, 33], [33, 2001], [65471, 3], [3, 65471], [65472, 65472],
  [65344, 77], [77, 65344],
]) for (const vectors of [0, 3, 4, 7, 8, 9, 11, 12, 13, 15, 16, 17, 23, 24, 25, 65, 0x10000000, 0xffffffff]) {
  let expected;
  for (const { api, file, page } of profiles) {
    page.set(input);
    let status = "ok";
    try {
      const base = page.byteOffset;
      api.chachaBlocks(base + dst, base + src, 0, vectors);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      status = "trap";
    }
    const result = [status, page.slice()];
    if (!expected) expected = result;
    else assert.deepEqual(result, expected, `${file} source ${src} destination ${dst} vectors ${vectors}`);
  }
}
console.log("ChaCha20 schedules preserved overlap, trapping accesses, and preceding writes.");

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
const counter = () => m.local.get(0, b.i32);
const vector = () => m.local.get(1, b.v128);
const integer = x => m.i32.const(x);
const shuffle = lanes => m.i8x16.shuffle(vector(), vector(), lanes.flatMap(lane =>
  [4 * lane, 4 * lane + 1, 4 * lane + 2, 4 * lane + 3]));
for (const bound of [8, 9]) for (const signed of [false, true]) {
  const name = `count-${bound}-${signed}`;
  const range = (signed ? m.i32.lt_s : m.i32.lt_u)(counter(), integer(bound));
  const plain = m.loop("round", m.if(range, m.block(null, [
    m.local.set(1, m.if(m.i32.and(counter(), integer(1)),
      shuffle([3, 0, 1, 2]), shuffle([1, 2, 3, 0]))),
    m.local.set(1, m.i32x4.add(vector(), m.i32x4.splat(counter()))),
    m.local.set(0, m.i32.add(counter(), integer(1))),
    m.br("round"),
  ])));
  const paired = pairAlternatingRounds(m, plain);
  assert.notEqual(paired, plain);
  for (const [mode, loop] of [["plain", plain], ["auto", paired]]) {
    const exported = `${name}-${mode}`;
    m.addFunction(exported, b.i32, b.i32, [b.v128], m.block(null, [
      m.local.set(1, m.v128.const([1,0,0,0, 2,0,0,0, 3,0,0,0, 4,0,0,0])),
      loop,
      m.i32.add(m.i32x4.extract_lane(vector(), 0), counter()),
    ], b.i32));
    m.addFunctionExport(exported, exported);
  }
}
assert.ok(m.validate());
const { instance: { exports: gates } } = await WebAssembly.instantiate(m.emitBinary());
for (const bound of [8, 9]) for (const signed of [false, true]) {
  const name = `count-${bound}-${signed}`;
  for (const start of [-11, -2, -1, 0, 1, 2, 3, 8, 9, 10, 0x7fffffff])
    assert.equal(gates[name + "-auto"](start), gates[name + "-plain"](start));
}
m.dispose();
console.log("Paired rounds preserved dynamic initial parity, odd bounds, and the live counter.");
