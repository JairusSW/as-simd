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

function checkValid(text) {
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
const valid = Array.from({ length: 0x780 }, (_, i) => String.fromCodePoint(0x80 + i));
for (const prefix of ["", "ASCII title ".repeat(13), "𐐷世界".repeat(14)]) {
  for (const offset of [0, 1, 15, 47, 59, 63]) {
    checkValid(prefix + "Я".repeat(offset) + valid.join("") + "end");
  }
}
for (const [first, end] of [[0x800, 0xd800], [0xe000, 0x10000]]) {
  for (let start = first; start < end; start += 1024) {
    const text = Array.from({ length: Math.min(1024, end - start) }, (_, i) => String.fromCodePoint(start + i)).join("");
    checkValid(text);
    checkValid("AЯ" + text + "end");
  }
}

function observe(api, input, src, dst, mutation) {
  const end = api.memory.buffer.byteLength;
  const region = new Uint8Array(api.memory.buffer, end - 16384, 16384);
  const bytes = new Uint8Array(api.memory.buffer);
  const table = new DataView(api.memory.buffer);
  const mask = typeof mutation === "object" ? mutation.mask : 0xaaa;
  const kind = typeof mutation === "object" ? mutation.kind : mutation;
  const entry = Number(api.UTF8_BIG_INDEX_PTR.value) + 2 * mask;
  const savedEntry = table.getUint16(entry, true);
  const shuffle = Number(api.SHUF_UTF8_PTR.value) + 16 * (savedEntry & 255);
  const savedRow = bytes.slice(shuffle, shuffle + 16);
  // An output in the table region can overwrite more than the row used
  // by the first lookup. Save both tables so later cases start clean.
  const liveTables = dst < region.byteOffset ? [
    [Number(api.UTF8_BIG_INDEX_PTR.value), 4096 * 2],
    [Number(api.SHUF_UTF8_PTR.value), 209 * 16],
  ].map(([start, length]) => [start, bytes.slice(start, start + length)]) : [];
  region.fill(0xb9);
  bytes.set(input.subarray(0, end - src), src);
  if (kind === "entry") table.setUint16(entry, 0x0cd1, true);
  if (kind === "length") table.setUint16(entry, (17 << 8) | (savedEntry & 255), true);
  if (kind === "row") bytes[shuffle] = 5;
  let returned, trapped = false;
  try {
    returned = api.utf8_to_utf16le(src, input.length, dst);
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    trapped = true;
  }
  const out = bytes.slice(dst, Math.min(end, dst + input.length * 2 + 4));
  for (const [start, original] of liveTables) bytes.set(original, start);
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
    assert.deepEqual(result, results[0], profiles[1 + i] + " " + srcBack + "/" + dstBack + "/" + JSON.stringify(mutation));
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
if (profiles.includes("ascii-pairs")) {
  for (const count of [23, 24, 25, 35, 36, 47, 48, 49, 51, 59, 64]) {
    const ascii = "0123456789 abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ".slice(0, count);
    for (const text of [ascii + "é文".repeat(16), "é" + ascii + "文".repeat(16), "é1234567" + ascii + "𐐷".repeat(16)]) {
      checkValid(text);
      const original = Buffer.from(text);
      for (const offset of [22, 23, 24, 46, 47, 48, 52, 63]) {
        for (const byte of [0, 0x80, 0xc0, 0xe0, 0xf4, 0xf5]) {
          const input = Buffer.from(original);
          input[offset] = byte;
          for (const [src, dst] of [[7001, 4003], [7001, 7003], [7001, 6987], [7001, 54], [7001, 101], [79, 4003]])
            compare(input, src, dst);
        }
      }
    }
  }
}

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
if (profiles.includes("pair-plan")) {
  const mixed = Buffer.from("界aé好 xyê文-ü世界Z".repeat(23));
  const maskAt = start => {
    let mask = 0;
    for (let i = 0; i < 12; ++i) if ((mixed[start + i + 1] & 0xc0) !== 0x80) mask |= 1 << i;
    return mask;
  };
  const table = new DataView(variants[0].memory.buffer);
  const base = Number(variants[0].UTF8_BIG_INDEX_PTR.value);
  const first = maskAt(0);
  const step = table.getUint16(base + 2 * first, true) >> 8;
  for (const mask of [first, maskAt(step)]) {
    assert.ok(mask !== 0xaaa && mask !== 0x924 && mask !== 0xfff);
    assert.ok((table.getUint16(base + 2 * mask, true) & 255) < 145);
    for (const kind of ["entry", "row", "length"]) compare(mixed, 7001, 4003, { mask, kind });
  }
}
if (profiles.includes("triplet-halves")) {
  const triplets = Buffer.from("界好文漢字世".repeat(9) + "x界".repeat(17));
  // Exercise each byte of the full fast window with malformed or
  // boundary-class bytes, including the tag of the final lookahead.
  for (let offset = 0; offset < 64; ++offset) {
    const previous = triplets[offset];
    for (const byte of [0x00, 0x7f, 0x80, 0xbf, 0xc0, 0xe0, 0xed, 0xef, 0xf0, 0xf4, 0xf5]) {
      triplets[offset] = byte;
      compare(triplets, 7001, 4003);
    }
    triplets[offset] = previous;
  }
  for (const bytes of [24, 27, 31, 39, 40, 63, 64, 79, 80, 81, 256]) {
    compare(triplets, 7001, bytes);
    compare(triplets, bytes, 4097);
  }
  // The first 64 bytes are readable, including both original loads for
  // triplets at offset 36. A subsequent load traps after those stores.
  compare(Buffer.from("A".repeat(36) + "界".repeat(15)), 64, 4097);
  compare(triplets, 7001, "row");
}
console.log("Decoder schedules matched Node and preserved permissive results, scratch writes, mutable tables and traps.");
