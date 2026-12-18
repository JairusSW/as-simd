import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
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
function build(name, flags = [], profile = {}) {
  const file = `${out}/${name}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    fixture, "--config", "none", "-O3", "--transform", "./transform", ...flags,
    "-o", file, "-t", `${out}/${name}.wat`,
  ], { env: { ...env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", ...profile } });
  return readFileSync(file);
}
const native = build("native", ["--enable", "simd"]);
const portable = build("portable");
const polyfill = build("polyfill", [], { AS_SIMD_JSON_STRING_WORDS: "0" });
assert.notDeepEqual(portable, polyfill);
const wat = readFileSync(out + "/portable.wat", "utf8");
for (const name of ["copyRecords", "copyLowRecords"]) {
  const functionBody = wat.split(/^ \(func /m).find(body => body.startsWith(`$corpora/first-match/copy-runs/${name} `));
  assert.ok(functionBody?.includes("i64.store"));
  assert.doesNotMatch(functionBody, /\(call /);
}
const flags = ["--enable", "threads", "--sharedMemory", "--maximumMemory", "16"];
assert.deepEqual(build("shared", flags), build("shared-off", flags, { AS_SIMD_JSON_STRING_WORDS: "0" }));

const variants = await Promise.all([native, portable].map(async wasm => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm);
  api.memory.grow(2);
  return api;
}));
const tile = new Uint8Array(144);
const view = new DataView(tile.buffer);
function run(api, kernel, base, src, dst, last) {
  const memory = new Uint8Array(api.memory.buffer, base);
  memory.set(tile.subarray(0, Math.min(tile.length, memory.length)));
  let result;
  try {
    const end = api[kernel](base + src, base + last, base + dst);
    result = end - base;
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    result = "trap";
  }
  return [result, memory.slice(0, tile.length)];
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
  }
  // Overlapping buffers and every partial trailing source or destination span.
  for (let tail = 0; tail <= 48; tail++) {
    for (let i = 0; i < 72; i++) view.setUint16(2 * i, i + 65, true);
    for (const [src, dst] of [[tail, tail + 1], [tail + 1, tail], [1, 144 - tail], [144 - tail, 1]]) {
      const results = variants.map(api => run(api, kernel, api.memory.buffer.byteLength - tile.length, src, dst, src + 32));
      assert.deepEqual(results[1], results[0], `${kernel}/${src}/${dst}`);
    }
  }
}
console.log("Packed copies matched all UTF-16 values, overlapping tiles, and writes before traps.");
