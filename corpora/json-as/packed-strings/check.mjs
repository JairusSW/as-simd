import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const range = args.includes("--range");
const resume = args.includes("--resume");
const managedOnly = args.includes("--managed-only");
function createInstance(module) {
  const { exports: api } = new WebAssembly.Instance(module, {
    env: { abort() { throw Error("abort"); } },
  });
  api.memory.grow(range ? 3 : 2);
  return api;
}
const variants = args.filter(file => !["--range", "--resume", "--managed-only"].includes(file)).map(file => {
  const module = new WebAssembly.Module(readFileSync(file));
  return { api: createInstance(module), module, file };
});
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

if (resume) {
  // A leading escape enters the exceptional writer. A subsequent clean
  // block sends it back through the packed suffix scanner.
  for (let lane = 0; lane < 32; lane++) {
    for (const event of unusual) {
      const lead = "\\" + "q".repeat(31 + lane);
      output(lead + event + "a".repeat(48));
      output(lead + "𐐷雪" + event + "a".repeat(48) + "\\");
      output(lead + "\ud800" + event + "b".repeat(48));
    }
  }
}

function emit(srcOffset, size, dstOffset, text) {
  if (managedOnly) return;
  const outcomes = variants.map(variant => {
    // Raw addresses at the current limit must not overlap allocations made by
    // the managed-string checks or an earlier trapping call.
    const api = range ? createInstance(variant.module) : variant.api;
    const end = api.memory.buffer.byteLength;
    const tail = new Uint8Array(api.memory.buffer, end - 144, 144);
    tail.fill(0x41);
    const head = new Uint8Array(api.memory.buffer, end - 131200, 256);
    head.fill(0x41);
    if (text !== undefined) new Uint8Array(api.memory.buffer).set(Buffer.from(text, "utf16le"), end + srcOffset);
    let next;
    try {
      next = api.emit(end + srcOffset, size, end + dstOffset) - end;
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      next = "trap";
    }
    const memory = api.memory.buffer;
    return {
      next, capacity: memory.byteLength,
      head: new Uint8Array(memory, end - 131200, 256).slice(),
      tail: new Uint8Array(memory, end - 144, 144).slice(),
    };
  });
  for (let i = 1; i < outcomes.length; i++)
    assert.deepEqual(outcomes[i], outcomes[0], `${variants[i].file}: src ${srcOffset}, size ${size}, dst ${dstOffset}`);
}
for (const size of [...[0, 2, 4, 6, 8, 10, 12, 14], ...(range ? [16, 18, 24, 30, 32, 34, 40, 64, 66] : [])]) {
  emit(-size - 1, size, -70);
  emit(-size - 1, size, -75);
  emit(-size + 1, size, -32);
  emit(-32, size, -size - 3);
  emit(-32, size, -33);
  emit(-32, size, -29);
  emit(-32, size, -131068);
  emit(-131074, size, -25);
}
for (let units = 2; units <= 7; ++units) {
  const text = "Aͱ漢¥zƀZ".slice(0, units);
  for (const dst of [-104, -103, -102, -101, -100, -97, -70])
    emit(-100, units * 2, dst, text);
  emit(-units * 2, units * 2, -70, text);
}
if (range) {
  const mixed = "漢字\\\u0000\ud800\ud800\udc00\udfff\"å\uffff𐐷";
  for (let prefix = 0; prefix < 24; prefix++)
    output("p".repeat(prefix) + mixed + "plain tail ".repeat(6) + mixed);
  for (const available of [7, 8, 15, 16, 23, 24, 31, 32]) {
    emit(-96, 32, -2 - available);
    emit(-available, 32, -96);
  }
  for (const length of [16, 17, 31, 32, 33, 47, 48, 49, 65, 97]) {
    const clean = "Q".repeat(length);
    output(clean);
    output("雪".repeat(length));
    for (const lane of [0, 15, 16, 31, 32, length - 1]) {
      if (lane >= length) continue;
      const text = clean.slice(0, lane) + "\\" + clean.slice(lane + 1);
      output(text);
      emit(-65536, text.length * 2, -text.length * 2 - 6, text);
      emit(-65536, text.length * 2, -65535, text);
    }
  }
  if (resume) {
    for (const length of [255, 256, 257, 32767, 32768, 32769, 65553]) {
      for (const unit of ["Q", "雪"]) {
        const clean = unit.repeat(length);
        output(clean);
        output("\\" + clean);
        output(clean.slice(0, length - 16) + "\ud800" + clean.slice(-16));
      }
    }
  }
}
console.log(managedOnly ? "Managed strings matched across escape positions and copy windows." :
  "Packed strings matched across escape positions, copy windows, overlaps, and writes before traps.");
