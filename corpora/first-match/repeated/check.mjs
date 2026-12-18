import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wrap = process.argv.includes("--wrap");
const [plain, ...candidates] = process.argv.slice(2).filter(arg => arg !== "--wrap");
assert.ok(candidates.length);
const variants = await Promise.all([plain, ...candidates].map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(1);
  return api;
}));
for (const file of candidates) {
  const text = readFileSync(file.replace(/\.wasm$/, ".wat"), "utf8");
  const functions = text.split(/^ \(func /m);
  const body = name => functions.find(text => text.startsWith(`$corpora/first-match/repeated/scan/${name} `));
  // Some profiles implement the trailing-zero count in terms of clz.
  const count = /i(?:32|64)\.(?:ctz|clz)/;
  for (const name of ["scanTag", "scanByte", "scanWord"]) assert.match(body(name), count);
  for (const name of ["effectful", "mixedTag"]) assert.doesNotMatch(body(name), count);
}

function compare(name, start, end, expected) {
  const results = variants.map(api => {
    try {
      return api[name](start, end) >>> 0;
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      return "trap";
    }
  });
  for (const value of results) assert.equal(value, expected ?? results[0], [name, start, end]);
}

for (const [name, width, fill] of [["scanByte", 1, 0xa5], ["scanTag", 2, 0xaf33], ["scanWord", 4, 0x01dcabef]]) {
  const base = 65536 - 31;
  const put = (address, value) => {
    for (const api of variants) new DataView(api.memory.buffer)[`setUint${width * 8}`](address, value, true);
  };
  for (let lane = 0; lane < 64; ++lane) put(base + lane * width, fill);
  for (let length = 0; length < 64 * width; ++length)
    compare(name, base, base + length, base + Math.ceil(length / width) * width);
  for (let lane = 0; lane < 64; ++lane) {
    const address = base + lane * width;
    for (let bit = 0; bit < 8 * width; ++bit) {
      put(address, fill ^ (1 << bit));
      compare(name, base, base + 64 * width, address);
    }
    put(address, fill);
  }
  const edge = variants[0].memory.buffer.byteLength;
  for (let left = 0; left < 37; ++left) {
    const start = edge - left;
    for (let at = start; at + width <= edge; at += width) put(at, fill);
    for (let end = start; end < edge + 19; ++end) compare(name, start, end);
    if (left >= width) {
      put(start, fill ^ 1);
      compare(name, start, edge + 1);
    }
  }
}

// Failed probes still need the ordinary suffix on a malformed range.
compare("scanByte", 200, 199, 200);
for (const api of variants) {
  const data = new DataView(api.memory.buffer);
  data.setUint16(200, 0xaf33, true);
  data.setUint16(202, 0, true);
  assert.equal(api.effectful(200, 220, 100), 202);
  assert.equal(data.getUint32(100, true), 0x12345678);
}
if (wrap) {
  const start = 0xfffffff0;
  for (const api of variants) {
    api.memory.grow(65536 - api.memory.buffer.byteLength / 65536);
    const data = new DataView(api.memory.buffer);
    data.setUint16(start, 0xaf33, true);
    data.setUint16(start + 2, 0, true);
  }
  // start + 16 wraps to zero. The vector load itself still fits.
  compare("scanTag", start, 0, start);
  compare("scanByte", start, 0, start);
  compare("scanWord", start, 0, start);
}
console.log("Repeated-value scans matched each bit and lane, clipped bounds, page seams, and traps.");
