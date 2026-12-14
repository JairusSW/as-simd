import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/word-predicate-counters-test";
mkdirSync(out, { recursive: true });

async function build(profile) {
  const native = profile === "native";
  const path = `${out}/${profile}`;
  execFileSync("node_modules/.bin/asc", ["corpora/word-lane-algebra/counters.ts", "--config", "none", "-O3",
    native ? "--enable" : "--disable", "simd", ...(native ? [] : ["--transform", "./transform"]),
    "-o", `${path}.wasm`, "-t", `${path}.wat`], {
    env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_WORD_PREDICATE_COUNTERS: profile },
  });
  const { instance } = await WebAssembly.instantiate(readFileSync(`${path}.wasm`), {
    env: { abort() { throw Error("abort"); } },
  });
  const exports = instance.exports;
  const ptr = exports.memory.grow(1) * 65536 + 1;
  return { exports, ptr, data: new Uint8Array(exports.memory.buffer), wat: readFileSync(`${path}.wat`, "utf8") };
}

const [native, previous, candidate] = await Promise.all(["native", "0", "1"].map(build));
function body(wat, name) {
  return wat.split(/^ \(func /m).find(section => section.startsWith(`$corpora/word-lane-algebra/counters/${name} `));
}
function logicCount(wat, name) {
  return body(wat, name).match(/\bi64\.(?:add|sub|mul|and|or|xor|shl|shr_u)\b/g)?.length ?? 0;
}
assert.ok(logicCount(candidate.wat, "countLineBreaks") < logicCount(previous.wat, "countLineBreaks"));
assert.ok(logicCount(candidate.wat, "decrementClippedSamples") < logicCount(previous.wat, "decrementClippedSamples"));
assert.match(body(previous.wat, "countUtf8LeadingBytes"), /\bcall \$.*__new\b/);
assert.doesNotMatch(body(candidate.wat, "countUtf8LeadingBytes"), /\b(?:call|global\.(?:get|set))\b/);

const blocks = 16;
const span = blocks * 16;
const samples = [-32768, -12001, -12000, -11999, -1, 0, 11999, 12000, 12001, 32767];
const levels = [0, 1, 0x7fffffff, 0x80000000, 0x80000001, 0xfffffffe, 0xffffffff];
let seed = 0x4a1dc20f;
function input(seed) {
  const bytes = new Uint8Array(3 * span + 64);
  for (let i = 0; i < bytes.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    bytes[i] = seed;
  }
  return bytes;
}

for (const name of ["countLineBreaks", "decrementClippedSamples", "countDifferentInRange"]) {
  const a = span + 5, b = 2 * span + 13;
  for (let trial = 0; trial < 24; trial++) {
    const bytes = input(seed++);
    const view = new DataView(bytes.buffer);
    if (name === "countLineBreaks") {
      for (let i = 0; i < span; i++) bytes[a + i] = (trial + i) & 255;
      bytes[10] = 255;
      bytes[13] = 255;
    } else if (name === "decrementClippedSamples") {
      for (let i = 0; i < span; i += 2) view.setInt16(a + i, samples[(i / 2 + trial) % samples.length], true);
      view.setUint16(0, 0, true);
    } else {
      for (let i = 0; i < span; i += 4) {
        view.setUint32(a + i, levels[(i / 4) % levels.length], true);
        view.setUint32(b + i, levels[(i / 4 + trial) % levels.length], true);
      }
      view.setUint32(4, 0xffffffff, true);
    }
    const expected = bytes.slice();
    const want = new DataView(expected.buffer);
    for (let i = 0; i < span;) {
      if (name === "countLineBreaks") {
        want.setUint8(i, view.getUint8(i) + Number(bytes[a + i] === 10 || bytes[a + i] === 13));
        i++;
      } else if (name === "decrementClippedSamples") {
        const sample = view.getInt16(a + i, true);
        want.setUint16(i, view.getUint16(i, true) - Number(sample < -12000 || sample > 12000), true);
        i += 2;
      } else {
        const x = view.getUint32(a + i, true), y = view.getUint32(b + i, true);
        want.setUint32(i, view.getUint32(i, true) + Number(x !== 0 && x > y), true);
        i += 4;
      }
    }
    for (const offset of [0, a - 1, a, a + 1]) {
      const results = [native, previous, candidate].map(({ exports, ptr, data }) => {
        data.set(bytes, ptr);
        exports[name](ptr + offset, ptr + a, ...(name === "countDifferentInRange" ? [ptr + b] : []), blocks);
        return data.slice(ptr, ptr + bytes.length);
      });
      assert.deepEqual(results[0], offset === 0 ? expected : results[1], `${name} oracle at ${offset}`);
      assert.deepEqual(results[2], results[0], `${name} optimized at ${offset}`);
    }
  }
}

for (const name of ["countLineBreaks", "decrementClippedSamples", "countDifferentInRange"]) {
  for (const missing of [1, 8, 15]) {
    const results = [native, previous, candidate].map(({ exports, ptr, data }) => {
      const end = data.length;
      data.fill(0x6a, ptr, ptr + 32);
      data.fill(10, end - 32);
      const args = [ptr, end - 32 + missing, ...(name === "countDifferentInRange" ? [ptr + 32] : []), 2];
      assert.throws(() => exports[name](...args), WebAssembly.RuntimeError);
      assert.deepEqual(data.slice(ptr + 16, ptr + 32), new Uint8Array(16).fill(0x6a));
      return data.slice(ptr, ptr + 32);
    });
    assert.deepEqual(results[2], results[0]);
  }
}

for (const blocks of [0, 1, 127, 128, 129, 256, 257, 513]) {
  for (const pattern of ["all-leading", "all-continuation", "mixed"]) {
    const bytes = new Uint8Array(blocks * 16);
    let expected = 0;
    for (let i = 0; i < bytes.length; i++) {
      const lane = (i * 129 + (i >> 4)) & 255;
      bytes[i] = pattern === "all-leading" ? 0x61 : pattern === "all-continuation" ? 0x82 : lane;
      expected += Number((bytes[i] & 0xc0) !== 0x80);
    }
    for (const { exports, ptr, data } of [native, previous, candidate]) {
      data.set(bytes, ptr);
      assert.equal(exports.countUtf8LeadingBytes(ptr, blocks), expected, `${blocks} ${pattern}`);
      assert.deepEqual(data.slice(ptr, ptr + bytes.length), bytes);
    }
  }
}
for (const { exports, data } of [native, previous, candidate]) {
  assert.equal(exports.countUtf8LeadingBytes(data.length, 0), 0);
  assert.throws(() => exports.countUtf8LeadingBytes(data.length - 16 * 128, 129), WebAssembly.RuntimeError);
}
console.log("Packed predicate counters matched SIMD and the scalar oracle for wraparound, overlap, and traps.");
