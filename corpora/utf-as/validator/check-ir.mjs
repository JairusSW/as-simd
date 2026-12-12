import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { groupAsciiRuns } from "../../../transform/lib/ascii-runs.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const position = 3, base = 4, carry = 9, previous = 10, error = 11;
const slots = [5, 6, 7, 8];
const c = n => m.i32.const(n);
const i = index => m.local.get(index, b.i32);
const v = index => m.local.get(index, b.v128);
const make = () => {
  const clean = m.block(null, [
    m.local.set(error, m.v128.or(v(error), v(carry))),
    m.i8x16.splat(c(0)),
  ], b.v128);
  const condition = m.i32.eq(m.i8x16.bitmask(slots.map((slot, j) => {
    const address = j === 0 ? m.local.tee(base, m.i32.add(i(0), i(position)), b.i32) : i(base);
    return m.local.tee(slot, m.v128.load(16 * j, 1, address), b.v128);
  }).reduce((a, x) => m.v128.or(a, x))), c(0));
  const dirty = m.block(null, [
    m.local.set(error, m.v128.xor(v(error), v(slots[0]))),
    v(slots[3]),
  ], b.v128);
  return m.loop("blocks", m.if(m.i32.le_s(m.i32.add(i(position), c(64)), i(1)),
    m.block("work", [
      m.local.set(carry, m.if(condition, clean, dirty)),
      m.local.set(previous, v(slots[3])),
      m.local.set(position, m.i32.add(i(position), c(64))),
      m.br("blocks"),
    ])));
};
const dumps = [
  m.i32.store(0, 1, i(2), i(position)), m.i32.store(4, 1, i(2), i(base)),
  ...[...slots, previous, carry, error].map((index, slot) =>
    m.v128.store(8 + 16 * slot, 1, i(2), v(index))),
];
const vars = [b.i32, b.i32, ...Array(7).fill(b.v128)];
const args = b.createType([b.i32, b.i32, b.i32]);
for (const [schedule, retry] of [
  ["plain", "512"], ["2", "512"], ["4", "512"], ["offset2", "512"], ["offset4", "512"],
  ["2", "adaptive"], ["4", "adaptive"], ["offset4", "adaptive"], ["offset4", "4096"],
  ["recover2", "512"], ["recover4", "512"], ["recheck4", "512"], ["recover4", "adaptive"],
  ["offset8", "512"], ["offset16", "512"], ["boolean4", "512"], ["boolean8", "512"],
]) {
  process.env.AS_SIMD_ASCII_RUNS = schedule;
  process.env.AS_SIMD_ASCII_RETRY = retry;
  const loop = make();
  const name = schedule === "plain" ? "check_plain" : `check_${schedule}_${retry}`;
  const fn = m.addFunction(name, args, b.none, vars, m.nop());
  const selected = schedule === "plain" ? loop : groupAsciiRuns(m, fn, loop);
  if (schedule !== "plain") assert.notEqual(loop, selected, schedule);
  b._BinaryenFunctionSetBody(fn, m.block(null, [selected, ...dumps.map(expr => m.copyExpression(expr))]));
  m.addFunctionExport(name, name);
}
assert.ok(m.validate());
const { instance: {exports: api} } = await WebAssembly.instantiate(m.emitBinary());
const bytes = new Uint8Array(api.memory.buffer);
const profiles = Object.keys(api).filter(name => name.startsWith("check_"));
for (const length of [0, 63, 64, 128, 191, 192, 319, 320, 513, 2048]) {
  for (const dirty of [0, 15, 64, 127, 128, 191, 192, 255, 256, 319, 500, 2200]) {
    bytes.set(Uint8Array.from({ length: 2048 }, (_, i) => (i * 19 + i % 97) & 127), 1);
    if (dirty < length) bytes[1 + dirty] |= 128;
    api.check_plain(1, length, 4096);
    const expected = bytes.slice(4096, 4216);
    for (const profile of profiles) {
      api[profile](1, length, 8192);
      assert.deepEqual(bytes.slice(8192, 8312), expected, profile);
      assert.throws(() => api[profile](65536 - 159, 192, 8192), WebAssembly.RuntimeError, profile);
    }
  }
}
// A long intermittent prefix reaches the retry cap. Clean suffixes and their
// final pointer/vector state must still agree when a later wide probe succeeds.
const input = Uint8Array.from({ length: 48000 }, (_, j) => (j * 13 + (j % 91)) & 127);
for (let j = 33; j < 22001; j += 181) input[j] |= 128;
for (let j = 32017; j < 36001; j += 157) input[j] |= 128;
for (const length of [22052, 32000, 35777, 48000]) {
  bytes.set(input, 1);
  api.check_plain(1, length, 49152);
  const expected = bytes.slice(49152, 49272);
  for (const profile of profiles) {
    api[profile](1, length, 50176);
    assert.deepEqual(bytes.slice(50176, 50296), expected, profile);
  }
}
m.dispose();
console.log("Grouped ASCII loops preserved all vector and pointer locals and boundary traps.");
