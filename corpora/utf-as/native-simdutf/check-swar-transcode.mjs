import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf";
const heading = process.argv.includes("--bmp-heading");
const entry = heading || process.argv.includes("--bmp-entry");
const bmp = entry || process.argv.includes("--bmp");
const files = bmp ? ["scalar-control", "scalar-packed", "scalar-bmp"] : ["scalar-control-v8", "scalar-packed-v8"];
if (entry) files.push("scalar-bmp-entry");
if (heading) files.push("scalar-bmp-heading");
const binaries = files.map(name => readFileSync(`${root}/${name}.wasm`));
assert.equal(new Set(binaries.map(binary => binary.toString("base64"))).size, files.length);
const engines = await Promise.all(binaries.map(async binary => {
  const { instance } = await WebAssembly.instantiate(
    binary,
    { env: { abort() { throw new Error("AssemblyScript abort"); } } },
  );
  const api = instance.exports;
  api.memory.grow(1);
  // The added page is outside the allocations used by these direct calls.
  return { api, page: Buffer.from(api.memory.buffer).subarray(-65536) };
}));

function run(decode, input, src, dst, expected, length = decode ? input.length : input.length / 2) {
  const snapshots = engines.map(({ api, page }) => {
    page.fill(0x5a);
    input.copy(page, src);
    const base = api.memory.buffer.byteLength - page.length;
    const convert = decode ? api.decodeBatch : api.encodeBatch;
    let result;
    try {
      result = convert(base + src, length, base + dst, 1);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    if (expected) {
      assert.equal(result, decode ? expected.length / 2 : expected.length);
      assert.deepEqual(page.subarray(dst, dst + expected.length), expected);
      assert.equal(page[dst + expected.length], 0x5a);
    }
    return [result, Buffer.from(page)];
  });
  for (const snapshot of snapshots.slice(1))
    assert.deepEqual(snapshot, snapshots[0], `${decode ? "decode" : "encode"} src=${src} dst=${dst} length=${length}`);
}

for (let point = 0x10000; point < 0x110000; point += 1024) {
  const text = String.fromCodePoint(...Array.from({ length: 1024 }, (_, i) => point + i));
  const utf8 = Buffer.from(text), utf16 = Buffer.from(text, "utf16le");
  run(true, utf8, 1, 8193, utf16);
  run(false, utf16, 1, 8193, utf8);
}

const text = "𐀀𞤀😀\u{10ffff}".repeat(4);
for (const mixed of [text, "ASCII".repeat(7) + text, "中ß" + text, text + "猫éabc" + text]) {
  const utf8 = Buffer.from(mixed), utf16 = Buffer.from(mixed, "utf16le");
  run(true, utf8, 7, 1025, utf16);
  run(false, utf16, 7, 1025, utf8);
}

if (bmp) {
  for (const [start, end] of [[0x800, 0xd800], [0xe000, 0x10000]]) {
    for (let point = start; point < end; point += 256) {
      const text = String.fromCodePoint(...Array.from({ length: Math.min(256, end - point) }, (_, i) => point + i));
      run(true, Buffer.from(text), 3, 4099, Buffer.from(text, "utf16le"));
      run(false, Buffer.from(text, "utf16le"), 5, 4097, Buffer.from(text));
    }
  }
}

for (const valid of bmp ? [text, "ࠀ世界字\ud7ff\ue000\uffff".repeat(8)] : [text]) for (const decode of [true, false]) {
  const good = Buffer.from(valid, decode ? "utf8" : "utf16le");
  const bad = decode ? ["f0808080", "f4908080", "f5808080", "f0804180", "f09080", "c080".repeat(8)] :
    ["00d84100", "00dc00d8", "00d8", "00d8".repeat(8)];
  if (bmp && decode) bad.push("e09fbf", "eda080", "e88041", "efbf");
  for (const hex of bad) {
    const malformed = Buffer.from(hex, "hex");
    for (const offset of [0, 4, 12, 16, 28, good.length]) {
      const input = Buffer.concat([good.subarray(0, offset), malformed, good.subarray(offset)]);
      run(decode, input, 3, 1025);
    }
  }
  for (let length = 0; length <= good.length; length += decode ? 1 : 2) {
    const suffix = good.subarray(0, length);
    run(decode, suffix, 65536 - length, 1027);
    run(decode, suffix, 1, 65536 - length);
  }
  run(decode, good, 19, 21);
  run(decode, good, 19, 11);
  run(decode, good, 1, 65525);
  run(decode, good, 65536 - good.length, 1025, undefined, good.length);
  if (entry) {
    // The entry probe may read the first word, but the original loop still
    // determines the trap and any writes when the declared span overruns.
    const units = decode ? good.length : good.length / 2;
    run(decode, good.subarray(0, 8), 65528, 1025, undefined, units + 32);
    run(decode, good, 65536 - good.length, 1025, undefined, units + 32);
  }
}

if (heading) {
  const runText = "ࠀ世界字\ud7ff\ue000\uffff".repeat(88);
  for (const length of [4, 5, 7, 8, 9, 11, 15, 16, 31, 257]) {
    const text = "h".repeat(length) + runText;
    const input = Buffer.from(text, "utf16le");
    run(false, input, 3, 4099, Buffer.from(text));
    run(false, Buffer.from(text + "\ud800", "utf16le"), 3, 4099, undefined);
    run(false, input, 19, 21);
    run(false, input, 65536 - input.length, 4099, undefined, text.length + 16);
  }
}

console.log("Packed SWAR matches stock SWAR for all supplementary points" +
  (bmp ? " and all three-byte BMP points" : "") + ", mixed inputs, malformed input, overlap, and page edges.");
