import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";

const dir = resolve("build/utf-supplementary-encode");
const utf = resolve(process.env.UTF_AS_DIR ?? "../utf-as");
mkdirSync(dir + "/node_modules", { recursive: true });
try {
  symlinkSync(utf, dir + "/node_modules/utf-as", "dir");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  assert.equal(realpathSync(dir + "/node_modules/utf-as"), realpathSync(utf));
}
copyFileSync("corpora/utf-as/native-simdutf/batch.ts", dir + "/batch.ts");
const variants = [];
const wordVariants = [];
for (const enable of [
  "0", "1", "direct", "entry", "fields", "hybrid", "hybrid-mul",
  "entry-split", "entry-mixed", "entry-wrap", "entry-resume", "entry-resume-call", "entry-sampled", "entry-sampled-vector",
]) {
  const file = dir + "/" + enable;
  execFileSync(resolve("node_modules/.bin/asc"), [
    "batch.ts", "--config", "none", "--enable", "simd", "-O3",
    "--transform", resolve("transform/lib/index.js"), "-o", file + ".wasm", "-t", file + ".wat",
  ], {
    cwd: dir,
    env: {
      ...process.env,
      AS_SIMD_UTF_ENCODE_SUPPLEMENTARY: enable === "fields" ? "1" : enable,
      AS_SIMD_UTF_SUPPLEMENTARY: "0",
      AS_SIMD_HALFWORD_FIELDS: enable === "fields" ? "1" : "0",
    },
  });
  const text = readFileSync(file + ".wat", "utf8");
  assert.equal(text.includes("0x808080f0"), enable !== "0",
    "expected only the enabled encoder to pack the UTF-8 lead and continuation bytes");
  assert.equal(text.includes("i32x4.dot_i16x8_s"), enable === "fields", "expected the halfword pack to become a dot product");
  const sampled = enable.startsWith("entry-sampled");
  const wrapped = enable === "entry-wrap" || sampled || enable.startsWith("entry-resume");
  const mixed = enable.startsWith("hybrid") || enable === "entry-mixed" || (wrapped && enable !== "entry-sampled-vector");
  if (mixed) {
    assert.match(text, /i64\.load offset=16[\s\S]*i64\.load offset=24/);
    assert.match(text, /v128\.store[\s\S]*i64\.store offset=16[\s\S]*i64\.store offset=24/);
  }
  if (mixed && enable !== "hybrid")
    assert.equal([...text.matchAll(/i64\.const 16385\s+i64\.mul/g)].length, 4);
  if (enable === "entry-split" || enable === "entry-mixed" || wrapped)
    assert.match(text, /call [^\n]*__asSimdEncodeLeadingSurrogates/);
  if (wrapped) assert.match(text, /call [^\n]*__asSimdEncodeOrdinaryUtf16/);
  if (sampled) assert.match(text, /call [^\n]*__asSimdEncodeDenseUtf16/);
  if (enable === "entry-sampled-vector") {
    const leading = text.match(/^ \(func [^\n]*__asSimdEncodeLeadingSurrogates [\s\S]*?^ \)/m)?.[0];
    assert.ok(leading);
    assert.match(leading, /v128\.store[\s\S]*v128\.store offset=16/);
    assert.doesNotMatch(leading, /i64\.store/);
  }
  if (enable.startsWith("entry-resume")) {
    const ordinary = text.match(/^ \(func [^\n]*__asSimdEncodeOrdinaryUtf16 [\s\S]*?^ \)/m)?.[0];
    assert.ok(ordinary, "the ordinary loop should remain in a separate function");
    assert.match(ordinary, enable === "entry-resume-call"
      ? /call [^\n]*__asSimdEncodeSurrogateBranch/ : /call [^\n]*__asSimdEncodeLeadingSurrogates/);
  }
  const { instance } = await WebAssembly.instantiate(readFileSync(file + ".wasm"), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  variants.push(instance.exports);
  if (mixed) wordVariants.push(instance.exports);
}

for (const { memory } of variants) memory.grow(2);
const page = variants[0].memory.buffer.byteLength - 65536;
function compare(input, expected, src = page + 35, dst = page + 32001, units = input.length / 2, candidates = variants) {
  const snapshots = candidates.map(api => {
    const memory = Buffer.from(api.memory.buffer);
    memory.fill(0xa5, page);
    memory.set(input, src);
    let result;
    try {
      result = api.encodeBatch(src, units, dst, 1);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    if (Buffer.isBuffer(expected)) {
      assert.equal(result, expected.length);
      assert.deepEqual(memory.subarray(dst, dst + result), expected);
    } else if (expected !== undefined) {
      assert.equal(result, expected);
    }
    return [result, Buffer.from(memory.subarray(page))];
  });
  for (const snapshot of snapshots.slice(1)) assert.deepEqual(snapshot, snapshots[0]);
}

function points(text, src, dst, candidates) {
  compare(Buffer.from(text, "utf16le"), Buffer.from(text), src, dst, undefined, candidates);
}

// Exhaust all supplementary payloads in batches sized for the scratch page.
for (let base = 0x10000; base <= 0x10ffff; base += 2048) {
  points(String.fromCodePoint(...Array.from({ length: 2048 }, (_, lane) => base + lane)));
}
// Rotate the exhaustive input so every payload also reaches both GP
// positions in a packed word. Adjacent code points alone fix that parity.
for (const shift of [1, 4, 5]) {
  for (let base = 0; base < 0x100000; base += 2048) {
    const text = String.fromCodePoint(...Array.from({ length: 2048 }, (_, lane) =>
      0x10000 + ((base + lane + shift) & 0xfffff)));
    points(text, undefined, undefined, wordVariants);
  }
}
const run = "𐀀𐐷🎵🚀𠮷𝄞\u{10ffff}".repeat(16);
for (const prefix of ["", "A", "A".repeat(8), "A".repeat(17), "µ雪", "雪".repeat(21)]) {
  for (let count = 1; count <= 44; ++count) {
    points(prefix + run.slice(0, count * 2) + "雪" + run + "x");
  }
  for (const bad of ["\ud800", "\udc00", "\udbffx"]) {
    for (let pair = 0; pair < 56; ++pair) {
      compare(Buffer.from(prefix + run.slice(0, pair * 2) + bad + run, "utf16le"), -1);
    }
  }
}
const input = Buffer.from(run, "utf16le");
const end = page + 65536;
compare(input, "trap", page, end - input.length + 1);
compare(input, "trap", end - input.length, page, input.length / 2 + 1);
compare(input.subarray(0, 8), "trap", end - 8, page, input.length / 2);
points(run, end - input.length, page);
points(run, page, end - input.length);
points(run, page, page);
compare(input, undefined, page, page + 1);
points(run, page + 1, page);
compare(Buffer.alloc(0), -1, page, page + 1, -1);
compare(Buffer.alloc(0), 0, page, page + 1, 0);
// Exercise both sample positions, both pair alignments, and a malformed
// suffix after a qualifying sample.
for (const prefix of ["A".repeat(800), "世".repeat(801)]) {
  const dense = prefix + run.repeat(12);
  points(dense);
  points(dense + "z".repeat(701));
  compare(Buffer.from(dense + "\ud800z", "utf16le"), -1);
  const length = dense.length * 2;
  points(dense, end - length, page);
  compare(Buffer.from(dense, "utf16le"), "trap", end - length, page, dense.length + 1);
  compare(Buffer.from(dense, "utf16le"), undefined, page + 35, page + 37);
}
console.log("Verified every supplementary code point, mixed runs, malformed input, overlap, and memory boundaries.");
