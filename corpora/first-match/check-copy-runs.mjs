import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { cleanCopyRuns } from "../../transform/lib/clean-copy-runs.js";

const fixture = "corpora/first-match/copy-runs.ts";
const original = readFileSync(fixture, "utf8");
const out = "build/clean-copy-runs";
mkdirSync(out, { recursive: true });

function match(text) {
  const parser = new Parser();
  parser.parseFile(text, "independent.ts", true);
  return [...cleanCopyRuns(parser)].map(({ plan }) => plan.signed);
}
assert.deepEqual(match(original), [false, true]);
const threeMarkers = original.replace("i8x16.eq(bytes, i8x16.splat(126))",
  "v128.or(i8x16.eq(bytes, i8x16.splat(126)), i8x16.eq(bytes, i8x16.splat(46)))");
const noMarkers = original.replace(
  "const markers = v128.or(i8x16.eq(bytes, i8x16.splat(58)), i8x16.eq(bytes, i8x16.splat(126)));", "")
  .replace("v128.or(markers, controls)", "controls");
assert.deepEqual(match(threeMarkers), [false, true]);
assert.deepEqual(match(noMarkers), [false, true]);
for (const [before, after] of [
  ["i8x16.splat(126)", "i8x16.splat(127)"],
  ["load<v128>(read, 16)", "load<v128>(read + 16)"],
  ["store<v128>(write, right, 16)", "store<v128>(write, right, 17)"],
  ["const bytes =", "trace(); const bytes ="],
  ["v128.or(markers, controls)", "v128.or(markers, v128.or(controls, effect()))"],
  ["const markers = v128.or(i8x16.eq(bytes, i8x16.splat(58)), i8x16.eq(bytes, i8x16.splat(126)));",
    "const markers = v128.or(tagger, i8x16.eq(bytes, i8x16.splat(126)));\n    const tagger = i8x16.eq(bytes, i8x16.splat(58));"],
  ["i16x8.splat(<i16>0xe100)", "i16x8.splat(<i16>0xe200)"],
]) {
  assert.ok(original.includes(before));
  assert.deepEqual(match(original.replace(before, after)), [true]);
}
assert.deepEqual(match(original + "\nfunction load<T>(position: usize): T { return <T>position; }"), []);

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
function build(name, flags = [], profile = {}, input = fixture) {
  const file = `${out}/${name}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    input, "--config", "none", "-O3", "--transform", "./transform", ...flags,
    "-o", file, "-t", `${out}/${name}.wat`,
  ], { env: { ...env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", ...profile } });
  return readFileSync(file);
}
const native = build("native", ["--enable", "simd"]);
const portable = build("portable");
const polyfill = build("polyfill", [], { AS_SIMD_JSON_STRING_WORDS: "0" });
const copy = ["--enable", "bulk-memory"];
const bulk = build("bulk", copy, { AS_SIMD_WORD_COPY_BULK: "1" });
const tiled = build("tiled", copy, { AS_SIMD_WORD_COPY_BULK: "tiled" });
assert.match(readFileSync(out + "/bulk.wat", "utf8"), /memory\.copy/);
for (const engine of ["v8", "jsc"]) {
  const profile = { AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: engine };
  assert.deepEqual(build(engine, copy, profile), tiled);
}
const wago = { AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "wago" };
assert.deepEqual(build("wago", copy, wago), build("wago-off", copy, { ...wago, AS_SIMD_WORD_COPY_BULK: "0" }));
const firstLoop = original.slice(original.indexOf("  while (read"), original.indexOf("  return read;"));
const repeated = original.replace("  return read;", firstLoop + "  return read;");
const twoLoops = out + "/two-loops.ts";
writeFileSync(twoLoops, repeated);
build("two-loops", copy, { AS_SIMD_WORD_COPY_BULK: "1" }, twoLoops);
assert.equal((readFileSync(out + "/two-loops.wat", "utf8").match(/memory\.copy/g) ?? []).length, 3);
const noBulk = ["--disable", "bulk-memory"];
assert.deepEqual(build("bulk-off", noBulk, { AS_SIMD_WORD_COPY_BULK: "1" }), build("packed-off", noBulk));
const localLimit = out + "/local-limit.ts";
writeFileSync(localLimit, original.replace("stop: usize", "end: usize")
  .replace("  while (read <= stop)", "  const stop = end - 32;\n  while (read <= stop)"));
const localProfile = { AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "v8" };
const local = build("local-limit", copy, localProfile, localLimit);
assert.match(readFileSync(out + "/local-limit.wat", "utf8").split(/^ \(func /m)
  .find(body => body.startsWith("$build/clean-copy-runs/local-limit/copyRecords ")), /memory\.copy/);
const localNative = build("local-native", ["--enable", "simd"], localProfile, localLimit);
assert.notDeepEqual(portable, polyfill);
const wat = readFileSync(out + "/portable.wat", "utf8");
for (const name of ["copyRecords", "copyLowRecords"]) {
  const functionBody = wat.split(/^ \(func /m).find(body => body.startsWith(`$corpora/first-match/copy-runs/${name} `));
  assert.ok(functionBody?.includes("i64.store"));
  assert.doesNotMatch(functionBody, /\(call /);
}
const flags = ["--enable", "threads", "--sharedMemory", "--maximumMemory", "16"];
assert.deepEqual(build("shared", flags), build("shared-off", flags, { AS_SIMD_JSON_STRING_WORDS: "0" }));

async function instantiate(wasm) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm);
  api.memory.grow(2);
  return api;
}
const variants = await Promise.all([native, portable, bulk, tiled].map(instantiate));
const tile = new Uint8Array(144);
const view = new DataView(tile.buffer);
function run(api, kernel, base, src, dst, last, input = tile) {
  const memory = new Uint8Array(api.memory.buffer, base);
  memory.set(input.subarray(0, Math.min(input.length, memory.length)));
  let result;
  try {
    const end = api[kernel](base + src, base + last, base + dst);
    result = end - base;
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    result = "trap";
  }
  return [result, memory.slice(0, input.length)];
}
for (const [kernel, marker] of [["copyRecords", x => x < 17 || x === 58 || x === 126 || (x & 0xff00) === 0xe100],
  ["copyLowRecords", x => x < 27 || x === 61 || x === 95 || x >= 32768]]) {
  for (let value = 0; value <= 65535; value++) {
    tile.fill(0);
    for (let lane = 0; lane < 16; lane++) view.setUint16(1 + lane * 2, 65, true);
    view.setUint16(1 + ((value >>> 8) & 15) * 2, value, true);
    const results = variants.map(api => run(api, kernel, api.memory.buffer.byteLength - tile.length, 1, 65, 1));
    assert.equal(results[0][0], marker(value) ? 1 : 33);
    assert.deepEqual(results[1], results[0]);
    assert.deepEqual(results[2], results[0]);
    assert.deepEqual(results[3], results[0]);
  }
  // Overlapping buffers and every partial trailing source or destination span.
  for (let tail = 0; tail <= 48; tail++) {
    for (let i = 0; i < 72; i++) view.setUint16(2 * i, i + 65, true);
    for (const [src, dst] of [[tail, tail + 1], [tail + 1, tail], [1, 144 - tail], [144 - tail, 1]]) {
      const results = variants.map(api => run(api, kernel, api.memory.buffer.byteLength - tile.length, src, dst, src + 32));
      assert.deepEqual(results[1], results[0], `${kernel}/${src}/${dst}`);
      assert.deepEqual(results[2], results[0], `${kernel}/${src}/${dst}`);
      assert.deepEqual(results[3], results[0], `${kernel}/${src}/${dst}`);
    }
  }
  const span = new Uint8Array(4096);
  const words = new DataView(span.buffer);
  for (const length of [480, 512, 544, 1024]) {
    for (const hit of [-1, 0, 32, 480, 512, 1022]) {
      span.fill(0);
      for (let i = 0; i < length; i += 2) words.setUint16(i + 1, 65 + (i % 14), true);
      if (hit >= 0 && hit < length) words.setUint16(hit + 1, 1, true);
      for (const dst of [1537, 17, 1, span.length - length, span.length - length + 17]) {
        const results = variants.map(api =>
          run(api, kernel, api.memory.buffer.byteLength - span.length, 1, dst, 1 + length - 32, span));
        assert.deepEqual(results[2], results[0], `${kernel}/${length}/${hit}/${dst}`);
        assert.deepEqual(results[3], results[0], `${kernel}/${length}/${hit}/${dst}`);
      }
    }
    // Fail the span guard on the input side as well as the output side.
    // Matching stores before the trap cannot be skipped by bulk copying.
    span.fill(65);
    const end = span.length - length + 1;
    for (const pair of [[end, 1], [1, end]]) {
      const [src, dst] = pair;
      const results = variants.map(api =>
        run(api, kernel, api.memory.buffer.byteLength - span.length, src, dst, src + length - 32, span));
      assert.deepEqual(results[2], results[0], `${kernel}/${src}/${dst}`);
      assert.deepEqual(results[3], results[0], `${kernel}/${src}/${dst}`);
    }
  }
}
const pages = new Uint8Array(5 * 65536);
const word = new DataView(pages.buffer);
const localVariants = await Promise.all([localNative, local].map(instantiate));
for (const api of [...variants, ...localVariants]) api.memory.grow(5);
for (const length of [65504, 65536, 65568, 131072, 131104]) {
  for (const hit of [-1, 65504, 65536, 65568, 131040]) {
    for (let i = 0; i < length; i += 2) word.setUint16(1 + i, 65, true);
    if (hit >= 0 && hit < length) word.setUint16(1 + hit, 1, true);
    const results = variants.map(api => run(api, "copyRecords",
      api.memory.buffer.byteLength - pages.length, 1, 2 * 65536 + 65, 1 + length - 31, pages));
    for (const result of results.slice(1)) assert.deepEqual(result, results[0], `${length}/${hit}`);
    for (const api of localVariants) assert.deepEqual(run(api, "copyRecords",
      api.memory.buffer.byteLength - pages.length, 1, 2 * 65536 + 65, 1 + length + 1, pages), results[0]);
  }
}

console.log("Packed and bulk copies matched all UTF-16 values, overlapping tiles, window seams, and writes before traps.");
