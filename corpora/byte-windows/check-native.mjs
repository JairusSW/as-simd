import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const wide = files[0] === "--wide";
const rectangular = files[0] === "--rows-wide";
const rows = rectangular || files[0] === "--rows";
if (wide || rows) files.shift();
const bands = files[0] === "--bands";
if (bands) files.shift();
const channels = files[0] === "--channels";
if (channels) files.shift();
const bounded = files[0] === "--bounded";
const large = bounded || files[0] === "--large";
if (large) files.shift();
const size = bounded ? 393216 : large ? 196608 : 16384;
const lookaheadLimit = wide ? 32 : 8;
const lookaheads = rectangular ? [0, 254, 256, 258, 511, 512, 767, 768, 1023, 1024, 1025, 1028, 1031, 1032, 1033] :
  rows ? [0, 254, 256, 258, 510, 511, 512, 513, 514, 515, 516, 517, 518, 519, 520, 521] :
  Array.from({ length: lookaheadLimit + 1 }, (_, i) => i);
assert.ok(files.length > 1);
const apis = [];
for (const file of files) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(Math.ceil(size / 65536));
  apis.push(api);
}
const initial = Uint8Array.from({ length: size }, (_, i) => (i * 29 + (i >>> 3)) & 255);
const cases = [];
const counts = large ? [0, 8, 4095, 4096, 4097] : [0, 1, 7, 8, 9, 14, 15, 16, 17, 30, 31, 37, 63, 64, 65, 257];
if (bounded) counts.push(8191, 8192, 8193);
for (const count of counts) {
  const bytes = count * 16;
  cases.push([17, 1027, count], [17, 21, count], [21, 17, count], [17, 17, count]);
  cases.push([17, 18, count], [17, 19, count]);
  if (large) cases.push([17, 65569, count], [65569, 17, count]);
  if (bounded) cases.push([17, bytes + 49, count], [bytes + 49, 17, count]);
  if (rows) cases.push([273, 17, count], [529, 17, count], [531, 17, count], [534, 17, count]);
  if (rectangular) cases.push([785, 17, count], [1041, 17, count], [1049, 17, count]);
  if (bytes > 0) {
    for (const lookahead of lookaheads)
      cases.push([0, size - bytes - lookahead, count]);
    cases.push([size - bytes, 1, count], [size - bytes + 1, 1, count]);
  }
}
cases.push([0, size - 40, 0xffffffff], [size - 40, 0, 0xffffffff]);
const inputs = [[initial, cases]];
if (bands) {
  const crossing = [
    [17, 1027, 8], [17, 1027, 9], [17, 1027, 17], [17, 1027, 18], [17, 1027, 19],
    [17, 1027, 65], [17, 1027, 66], [17, 1027, 67], [17, 1027, 129],
    [17, 17, 67], [18, 17, 67], [17, 18, 67],
    [17, size - 16 * 67 - 12, 67], [size - 16 * 67 + 1, 17, 67],
  ];
  inputs.push([initial.map(byte => byte & 127), crossing], [initial.map(byte => byte | 128), crossing],
    [initial.map((byte, i) => (byte & 127) | ((i >>> 7 & 1) << 7)), crossing]);
  for (const bytes of [256, 1024]) {
    const src = 1027;
    // Only the verified band's lookahead begins in the opposite half.
    const boundary = initial.map((byte, i) => (byte & 127) | (i >= src + bytes ? 128 : 0));
    inputs.push([boundary, [[17, src, 129], [src, src, 129], [src + 1, src, 129]]]);
  }
}
if (channels) {
  for (const period of [4, 8]) {
    const pattern = initial.map((byte, i) => (byte & 127) | (i % period === 3 ? 128 : 0));
    for (const src of [1024, 1027]) {
      const spanning = [[17, src, 65], [17, src, 67], [17, src, 129], [src, src, 67], [src + 1, src, 67]];
      inputs.push([pattern, spanning]);
      for (const halo of [256, 1024]) {
        const changed = pattern.slice();
        changed[src + halo + 3] ^= 128;
        inputs.push([changed, spanning]);
      }
    }
  }
}
for (const name of Object.keys(apis[0]).filter(name =>
  typeof apis[0][name] === "function" && !name.startsWith("__"))) {
  for (const [input, positions] of inputs) for (const [dst, src, count] of positions) {
    const observed = apis.map((api, i) => {
      const base = api.memory.buffer.byteLength - size;
      const bytes = new Uint8Array(api.memory.buffer, base, size);
      bytes.set(input);
      let trapped = false;
      let value;
      try {
        value = api[name](base + dst, base + src, count);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError, `${files[i]} ${name} ${dst} ${src} ${count}: ${error}`);
        trapped = true;
      }
      return { value, trapped, bytes: bytes.slice() };
    });
    for (const [i, actual] of observed.slice(1).entries())
      assert.deepEqual(actual, observed[0], `${files[i + 1]} ${name} ${dst} ${src} ${count}`);
  }
}
console.log("Native byte windows preserved overlap, exact spans, and writes before a trap.");
