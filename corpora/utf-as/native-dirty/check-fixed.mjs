import assert from "node:assert/strict";
import { isUtf8 } from "node:buffer";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, ...profiles] = process.argv.slice(2);
const modules = [];
for (const profile of profiles) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(join(dir, profile + ".wasm")), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const ptr = api.__pin(api.__new(131072, 1)) + 3;
  modules.push({ api, ptr });
}
assert.ok(modules.length >= 2);
function check(input) {
  const expected = isUtf8(input);
  let scratch;
  for (const { api, ptr } of modules) {
    const io = new Uint8Array(api.memory.buffer);
    const start = api.scratchPtr();
    io.set(input, ptr);
    io.fill(0x55, start, start + 64);
    assert.equal(Boolean(api.validateUtf8(ptr, input.length)), expected);
    const after = io.slice(start, start + 64);
    if (scratch) assert.deepEqual(after, scratch);
    else scratch = after;
  }
}
for (const text of ["Приветмир", "你好世界日本語"]) {
  const dense = Buffer.from(text.repeat(78));
  for (const prefix of [0, 63, 64, 128, 256, 512]) {
    const data = Buffer.concat([Buffer.alloc(prefix, 65), dense]);
    for (const length of [0, 16, 63, 64, 191, 192, 193, 255, 256, 383, 384, 385, 640]) {
      check(data.subarray(0, prefix + length));
    }
    for (const lane of [0, 1, 14, 15, 16, 31, 32, 47, 48, 63, 64, 127, 128, 175, 176, 191, 192, 193, 383, 384]) {
      for (const value of [0x41, 0x80, 0xbf, 0xc0, 0xc1, 0xe0, 0xed, 0xf4, 0xff]) {
        const edited = Buffer.from(data);
        edited[prefix + lane] = value;
        check(edited);
      }
    }
  }
}
for (const partial of [Buffer.from([0xc2]), Buffer.from([0xe4, 0xb8]), Buffer.from([0xf0, 0x90, 0x80])]) {
  const input = Buffer.concat([Buffer.alloc(64 - partial.length, 65), partial, Buffer.from("世界".repeat(96))]);
  check(input);
}
for (const head of ["Ж", "界"]) {
  const prefix = Buffer.from(head.repeat((192 / Buffer.byteLength(head)) * 4));
  for (const tail of ["ASCII text", "éèà", "世界", "\u0800\ud7ff", "🎵😀", "\u0080"]) {
    const bytes = Buffer.from(tail.repeat(30));
    for (const end of [1, 2, 3, 4, 15, 16, 17, 63, 64, 65, bytes.length]) {
      check(Buffer.concat([prefix, bytes.subarray(0, end)]));
    }
  }
  for (const tail of [[0x80], [0xc0, 0x80], [0xe0, 0x80, 0x80], [0xed, 0xa0, 0x80]]) {
    check(Buffer.concat([prefix, Buffer.from(tail)]));
  }
}
// Make the document sampler take the mixed ASCII / two-byte path.
// Damage a byte at an ordinary chunk boundary, a sample, or a tail.
const sampled = Buffer.from(("Жёлтый трамвай and ASCII. ").repeat(2421));
assert.ok(sampled.length >= 65536 && sampled.length < 131069);
check(sampled);
for (const offset of [15, 16, 31, 32, 63, 64, 127, 128, sampled.length >>> 3, sampled.length - 4]) {
  for (const byte of [0x41, 0x80, 0xbf, 0xc1, 0xe0, 0xed, 0xf4, 0xff]) {
    const input = Buffer.from(sampled);
    input[offset] = byte;
    check(input);
  }
}
console.log("Fixed-width validation preserved Node's verdict and the exported scratch bytes.");
