import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, ...selection] = process.argv.slice(2);
const profiles = selection.length
  ? selection : ["0", "two", "two-mixed", "two-window", "two-window-mixed", "two-window-probe"];
const variants = [];
const binary = name => readFileSync(join(dir, "observe-" + name + ".wasm"));
for (const name of profiles) {
  if (name !== profiles[0]) assert.notDeepEqual(binary(name), binary(profiles[0]), name);
  const { instance: { exports: api } } = await WebAssembly.instantiate(binary(name), {
    env: { abort() { throw Error("abort"); } },
  });
  api.memory.grow(1);
  variants.push(api);
}

const valid = Array.from({ length: 0x780 }, (_, i) => String.fromCodePoint(0x80 + i));
for (const prefix of ["", "ASCII title ".repeat(13), "𐐷世界".repeat(14)]) {
  for (const offset of [0, 1, 15, 47, 59, 63]) {
    const text = prefix + "Я".repeat(offset) + valid.join("") + "end";
    const input = Buffer.from(text);
    const expected = Buffer.from(text, "utf16le");
    for (const api of variants) {
      const src = api.memory.buffer.byteLength - 16381;
      const dst = src + 8196;
      new Uint8Array(api.memory.buffer, src, input.length).set(input);
      assert.equal(api.utf8_to_utf16le(src, input.length, dst), text.length);
      assert.deepEqual(Buffer.from(api.memory.buffer, dst, expected.length), expected);
    }
  }
}

function observe(api, input, src, dst, mutation) {
  const end = api.memory.buffer.byteLength;
  const region = new Uint8Array(api.memory.buffer, end - 16384, 16384);
  const bytes = new Uint8Array(api.memory.buffer);
  const table = new DataView(api.memory.buffer);
  const entry = Number(api.UTF8_BIG_INDEX_PTR.value) + 2 * 0xaaa;
  const shuffle = Number(api.SHUF_UTF8_PTR.value) + 16 * 63;
  const savedEntry = table.getUint16(entry, true);
  const savedRow = bytes.slice(shuffle, shuffle + 16);
  region.fill(0xb9);
  bytes.set(input.subarray(0, end - src), src);
  if (mutation === "entry") table.setUint16(entry, 0x0cd1, true);
  if (mutation === "row") bytes[shuffle] = 5;
  let returned, trapped = false;
  try {
    returned = api.utf8_to_utf16le(src, input.length, dst);
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    trapped = true;
  }
  const out = bytes.slice(dst, Math.min(end, dst + input.length * 2 + 4));
  table.setUint16(entry, savedEntry, true);
  bytes.set(savedRow, shuffle);
  return { returned, trapped, bytes: region.slice(), out };
}

function compare(input, srcBack, dstBack, mutation) {
  const results = variants.map(api => {
    const end = api.memory.buffer.byteLength;
    const dst = dstBack === "row" ? Number(api.SHUF_UTF8_PTR.value) + 16 * 63 - 16 : end - dstBack;
    return observe(api, input, end - srcBack, dst, mutation);
  });
  for (const [i, result] of results.slice(1).entries())
    assert.deepEqual(result, results[0], profiles[1 + i] + " " + srcBack + "/" + dstBack + "/" + mutation);
}

const data = Buffer.from("ПриветмирЗдравствуй".repeat(9));
for (const [src, dst] of [[7001, 4003], [63, 4097], [4097, 63], [4097, 128], [4097, 4096], [4097, 4101]]) {
  for (const offset of [0, 31, 48, 59, 60, 63, 64, 117, 119, 120, 123]) {
    for (const byte of [0x41, 0x80, 0xc0, 0xe0, 0xf4, 0xf5]) {
      const input = Buffer.from(data);
      input[offset] = byte;
      compare(input, src, dst);
    }
  }
}
for (const mutation of ["entry", "row"]) compare(data, 7001, 4003, mutation);
compare(data, 7001, "row");
if (selection.length) {
  const mixed = Buffer.from("Яaݓb€世界!𐐷".repeat(8));
  for (const offset of [0, 1, 7, 8, 15, 16, 23, 24, 31, 32, 39, 40, 47, 48, 55, 56, 62, 63]) {
    const point = mixed[offset];
    for (let value = 0; value < 256; value++) {
      mixed[offset] = value;
      compare(mixed, 7001, 4003);
    }
    mixed[offset] = point;
  }
}
console.log("Decoder schedules matched Node and preserved permissive results, scratch writes, mutable tables and traps.");
