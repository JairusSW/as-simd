import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { byteMapChain, replicatedByteWords } from "../../transform/lib/byte-map-chain.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");

let seed = 0x7cb98412;
function random() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
}
const bytes = make => Array.from({ length: 16 }, make);
const load = () => m.v128.load(0, 1, m.i32.const(0));
const cases = [];
const wordCases = [];
for (let i = 0; i < 128; i++) {
  const literal = bytes(() => random() & 255);
  const order = bytes(() => random() & 31);
  const invert = bytes(() => random() & 255);
  const clear = bytes(() => random() & 255);
  const set = i % 2 ? bytes(() => random() & 255) : bytes(() => 0);
  const select = bytes(() => random() & 31);
  const sequence = [
    m.i8x16.shuffle(load(), m.v128.const(literal), order),
    m.v128.xor(load(), m.v128.const(invert)),
    m.v128.andnot(load(), m.v128.const(clear)),
    m.v128.or(m.v128.const(set), load()),
    m.i8x16.swizzle(load(), m.v128.const(select)),
  ];
  for (const permutation of ["1", "swizzle", "shuffle"]) {
    const map = byteMapChain(m, sequence, permutation)?.emit;
    assert.equal(typeof map, "function", `uncomposed case ${i}/${permutation}`);
    const name = `map${i}_${permutation}`;
    m.addFunction(name, b.none, b.none, [], m.v128.store(0, 1, m.i32.const(16), map(load())));
    m.addFunctionExport(name, name);
    cases.push({ name, literal, order, invert, clear, set, select });
  }
}
for (let i = 0; i < 128; i++) {
  const channels = [random() & 3, random() & 3];
  const mask = bytes((_, lane) => i & 1 ? random() & 255 : lane % 4 < 3 ? 255 : 0);
  const flip = bytes(() => random() & 255);
  const mapping = bytes((_, lane) => ({ source: (lane & ~3) + channels[lane >> 3], keep: mask[lane], flip: flip[lane] }));
  const words = replicatedByteWords(m, mapping);
  assert.equal(words?.length, 2);
  const name = `packed${i}`;
  m.addFunction(name, b.none, b.none, [], m.block(null, words.map((emit, word) =>
    m.i64.store(16 + word * 8, 1, m.i32.const(0), emit(m.i64.load(word * 8, 1, m.i32.const(0)))))));
  m.addFunctionExport(name, name);
  wordCases.push({ name, mapping });
}
const wasm = m.emitBinary();
m.dispose();
const { instance: { exports: api } } = await WebAssembly.instantiate(wasm);
const io = new Uint8Array(api.memory.buffer, 0, 32);
for (const { name, literal, order, invert, clear, set, select } of cases) {
  for (let sample = 0; sample < 256; ++sample) {
    const input = bytes((_, lane) => (sample + lane * 37) & 255);
    const picked = order.map(lane => lane < 16 ? input[lane] : literal[lane - 16]);
    const changed = picked.map((value, lane) => ((value ^ invert[lane]) & ~clear[lane]) | set[lane]);
    const expected = select.map(lane => changed[lane] ?? 0);
    io.set(input, 0);
    api[name]();
    assert.deepEqual([...io.subarray(16)], expected, `${name}, sample ${sample}`);
  }
}
for (const { name, mapping } of wordCases) {
  for (let sample = 0; sample < 256; ++sample) {
    const input = bytes((_, lane) => (sample + lane * 37) & 255);
    const expected = mapping.map(({ source, keep, flip }) => (input[source] & keep) ^ flip);
    io.set(input, 0);
    api[name]();
    assert.deepEqual([...io.subarray(16)], expected, `${name}, sample ${sample}`);
  }
}
console.log("Verified three SIMD schedules and packed replication on 128 byte maps each.");
