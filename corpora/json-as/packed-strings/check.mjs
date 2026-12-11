import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("abort"); } },
  });
  api.memory.grow(2);
  return { api };
}));
assert.ok(variants.length > 1);

function output(text) {
  const bytes = Buffer.from(text, "utf16le");
  let plain;
  for (const { api } of variants) {
    const string = api.__pin(api.__new(bytes.length, 2));
    new Uint8Array(api.memory.buffer, string, bytes.length).set(bytes);
    const ptr = api.stringify(string);
    const size = new DataView(api.memory.buffer).getUint32(ptr - 4, true);
    const encoded = Buffer.from(api.memory.buffer, ptr, size).toString("utf16le");
    assert.equal(JSON.parse(encoded), text);
    if (plain === undefined) plain = encoded;
    else assert.equal(encoded, plain);
    api.__unpin(string);
  }
}
const unusual = [
  "\u0000", "\u0001", "\u001f", "\u0020", "\\", '"', "\u007f", "\u0080",
  "\u7fff", "\u8000", "\ud7ff", "\ud800", "\udbff", "\udc00", "\udfff", "\ue000",
  "\uffff", "𐐷", "\\n",
];
for (let units = 0; units <= 34; units++) {
  const base = "Q".repeat(units);
  output(base);
  for (let lane = 0; lane < units; lane++) {
    for (const special of unusual) output(base.slice(0, lane) + special + base.slice(lane + 1));
  }
}

function emit(srcOffset, size, dstOffset) {
  const outcomes = variants.map(({ api }) => {
    const end = api.memory.buffer.byteLength;
    const tail = new Uint8Array(api.memory.buffer, end - 144, 144);
    tail.fill(0x41);
    const head = new Uint8Array(api.memory.buffer, end - 131200, 256);
    head.fill(0x41);
    let next;
    try {
      next = api.emit(end + srcOffset, size, end + dstOffset) - end;
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      next = "trap";
    }
    return { next, head: head.slice(), tail: tail.slice() };
  });
  for (const actual of outcomes.slice(1)) assert.deepEqual(actual, outcomes[0]);
}
for (const size of [0, 2, 4, 6, 8, 10, 12, 14]) {
  emit(-size - 1, size, -70);
  emit(-size - 1, size, -75);
  emit(-size + 1, size, -32);
  emit(-32, size, -size - 3);
  emit(-32, size, -33);
  emit(-32, size, -29);
  emit(-32, size, -131068);
  emit(-131074, size, -25);
}
console.log("Packed strings matched all escape positions, overlap, and writes through memory traps.");
