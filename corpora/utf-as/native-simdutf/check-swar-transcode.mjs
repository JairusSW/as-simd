import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = "build/utf-as-v-simdutf";
const engines = await Promise.all(["control", "packed"].map(async variant => {
  const { instance } = await WebAssembly.instantiate(
    readFileSync(`${root}/scalar-${variant}-v8.wasm`),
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
  assert.deepEqual(snapshots[0], snapshots[1], `${decode ? "decode" : "encode"} src=${src} dst=${dst} length=${length}`);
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

for (const decode of [true, false]) {
  const good = Buffer.from(text, decode ? "utf8" : "utf16le");
  const bad = decode ? ["f0808080", "f4908080", "f5808080", "f0804180", "f09080", "c080".repeat(8)] :
    ["00d84100", "00dc00d8", "00d8", "00d8".repeat(8)];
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
}

console.log("Packed SWAR matches stock SWAR for all supplementary points, mixed inputs, malformed input, overlap, and page edges.");
