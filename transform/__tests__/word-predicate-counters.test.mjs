import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "build/word-predicate-counters-test";
mkdirSync(out, { recursive: true });

async function build(profile, source = "corpora/word-lane-algebra/counters.ts", bounds = "1", sums = "1") {
  const native = profile === "native";
  const path = `${out}/${source.split("/").at(-1)}-${profile}-${bounds}-${sums}`;
  execFileSync("node_modules/.bin/asc", [source, "--config", "none", "-O3",
    native ? "--enable" : "--disable", "simd", ...(native ? [] : ["--transform", "./transform"]),
    "-o", `${path}.wasm`, "-t", `${path}.wat`], {
    env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_WORD_PREDICATE_COUNTERS: profile,
      AS_SIMD_WORD_COUNTER_BOUNDS: bounds, AS_SIMD_WORD_COUNTER_SUMS: sums },
  });
  const { instance } = await WebAssembly.instantiate(readFileSync(`${path}.wasm`), {
    env: { abort() { throw Error("abort"); } },
  });
  const exports = instance.exports;
  const ptr = exports.memory.grow(1) * 65536 + 1;
  return { exports, ptr, data: new Uint8Array(exports.memory.buffer), wat: readFileSync(`${path}.wat`, "utf8") };
}

const [native, previous, candidate, guarded, unfusedSum] = await Promise.all([
  build("native"), build("0"), build("1"), build("1", undefined, "0"), build("1", undefined, "1", "0"),
]);
function body(wat, name) {
  return new RegExp(`^ \\(func \\$\\S*/${name} [^]*?\\n \\)`, "m").exec(wat)?.[0] ?? "";
}
function logicCount(wat, name) {
  return body(wat, name).match(/\bi64\.(?:add|sub|mul|and|or|xor|shl|shr_u)\b/g)?.length ?? 0;
}
assert.ok(logicCount(candidate.wat, "countLineBreaks") < logicCount(previous.wat, "countLineBreaks"));
assert.ok(logicCount(candidate.wat, "decrementClippedSamples") < logicCount(previous.wat, "decrementClippedSamples"));
// The compiler can inline the allocation and update the GC total directly.
assert.match(body(previous.wat, "countUtf8LeadingBytes"), /\b(?:call \$\S*\/__new|global\.set \$~lib\/rt\/itcms\/total)\b/);
assert.doesNotMatch(body(candidate.wat, "countUtf8LeadingBytes"), /\b(?:call|global\.(?:get|set))\b/);
assert.ok(logicCount(candidate.wat, "countUtf8LeadingBytes") < logicCount(guarded.wat, "countUtf8LeadingBytes"));
assert.ok(logicCount(candidate.wat, "countUtf8LeadingBytes") < logicCount(unfusedSum.wat, "countUtf8LeadingBytes"));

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

const tripCounts = [
  { name: "maxFit", limit: 255, initial: 0, step: "", trips: 255 },
  { name: "cannotFit", limit: 256, initial: 0, step: "", trips: 256 },
  { name: "nonzeroStart", limit: 255, initial: 1, step: "", trips: 255 },
  { name: "rewoundIndex", limit: 255, initial: 0, step: "if (!rewound && i == 254) { i = 0; rewound = true; }", trips: 509 },
];
const proofFixture = `${out}/bounds.ts`;
writeFileSync(proofFixture, tripCounts.map(({ name, limit, initial, step }) => `
export function ${name}(dst: usize, src: usize): void {
  let rewound = false;
  let counter = i8x16.splat(${initial});
  for (let i: u32 = 0; i < ${limit}; i++) {
    counter = i8x16.sub(counter, i8x16.eq(v128.load(src), i8x16.splat(23)));
    src += 16;
    ${step}
  }
  v128.store(dst, counter);
}
`).join("\n"));
const [unbounded, optimized] = await Promise.all([build("1", proofFixture, "0"), build("1", proofFixture)]);
assert.ok(logicCount(optimized.wat, "maxFit") < logicCount(unbounded.wat, "maxFit"));
for (const { name, initial, trips } of tripCounts) {
  if (name !== "maxFit") assert.equal(body(optimized.wat, name), body(unbounded.wat, name), name);
  for (const { exports, ptr, data } of [unbounded, optimized]) {
    data.fill(23, ptr, ptr + trips * 16);
    for (let i = 0; i < trips; i++) data[ptr + i * 16 + 1] = 0;
    exports[name](ptr + trips * 16, ptr);
    const expected = new Uint8Array(16).fill((initial + trips) & 255);
    expected[1] = initial;
    assert.deepEqual(data.slice(ptr + trips * 16, ptr + (trips + 1) * 16), expected, name);
  }
}
writeFileSync(`${out}/oversize.ts`, "export function cap<T>(a: T, b: T): T { return <T>256; }");
const shadowFixture = `${out}/shadow.ts`;
writeFileSync(shadowFixture, `
import { cap as min } from "./oversize";
export function shadowedBound(dst: usize, src: usize, blocks: u32): void {
  const bound = min<u32>(blocks, 128);
  let counter = i8x16.splat(0);
  for (let i: u32 = 0; i < bound; i++) {
    counter = i8x16.sub(counter, i8x16.eq(v128.load(src), i8x16.splat(23)));
    src += 16;
  }
  v128.store(dst, counter);
}
`);
const shadow = await build("1", shadowFixture);
shadow.data.fill(23, shadow.ptr, shadow.ptr + 256 * 16);
shadow.exports.shadowedBound(shadow.ptr + 256 * 16, shadow.ptr, 300);
assert.deepEqual(shadow.data.slice(shadow.ptr + 256 * 16, shadow.ptr + 257 * 16), new Uint8Array(16));

const sumFixture = `${out}/horizontal.ts`;
const extract = (last = 3) => [0, 1, 2, last].map(i => `i32x4.extract_lane(wide, ${i})`).join(" + ");
writeFileSync(sumFixture, [8, 16].flatMap(width => ["complete", "repeat", "reuse", "escape"].map(mode => {
  const lanes = 128 / width;
  const narrow = width === 8 ? "const narrow = i16x8.extadd_pairwise_i8x16_u(counter);" : "";
  return `
export function ${mode}${width}(src: usize, dst: usize, update: bool): i32 {
  let counter = v128.load(src);
  if (update) counter = i${width}x${lanes}.sub(counter, i${width}x${lanes}.eq(counter, i${width}x${lanes}.splat(0)));
  ${narrow}
  const wide = i32x4.extadd_pairwise_i16x8_u(${width === 8 ? "narrow" : "counter"});
  const sum = ${extract(mode === "repeat" ? 2 : 3)};
  ${mode === "reuse" ? "v128.store(dst, wide);" : ""}
  ${mode === "escape" ? "escapeCounter(counter, dst);" : ""}
  return sum;
}
`;
})).join("\n") + `
@noinline function escapeCounter(value: v128, dst: usize): void { v128.store(dst, value); }
`);
const [sumReference, sumCandidate, sumControl] = await Promise.all([
  build("native", sumFixture), build("1", sumFixture), build("1", sumFixture, "1", "0"),
]);
for (const width of [8, 16]) {
  const size = width / 8;
  const direct = body(sumCandidate.wat, `complete${width}`);
  assert.match(direct, /\bi64\.mul\b/);
  assert.ok(logicCount(sumCandidate.wat, `complete${width}`) < logicCount(sumControl.wat, `complete${width}`));
  for (const mode of ["repeat", "reuse", "escape"])
    assert.equal(body(sumCandidate.wat, `${mode}${width}`), body(sumControl.wat, `${mode}${width}`));
  for (const values of [new Uint8Array(16).fill(255), Uint8Array.from({ length: 16 }, (_, i) => (i % 5) * 63)]) {
    for (const update of [0, 1]) {
      for (const mode of ["complete", "repeat", "reuse", "escape"]) {
        const name = `${mode}${width}`;
        const results = [sumReference, sumCandidate].map(({ exports, ptr, data }) => {
          data.set(values, ptr);
          data.fill(0x6a, ptr + 32, ptr + 48);
          const sum = exports[name](ptr, ptr + 32, update);
          return [sum, data.slice(ptr + 32, ptr + 48)];
        });
        assert.deepEqual(results[1], results[0], name);
        if (mode === "complete" && values.every(value => value === 255))
          assert.equal(results[1][0], (2 ** width - 1) * 16 / size, name);
      }
    }
  }
}
console.log("Packed predicate counters matched SIMD and the scalar oracle for bounded ranges, wraparound, overlap, and traps.");
