import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { structuralScans } from "../../../transform/lib/structural-scan-pattern.js";

const fixture = "corpora/json-as/structural/standalone.ts";
const source = readFileSync(fixture, "utf8");
const out = "build/json-structural-shape";
mkdirSync(out, { recursive: true });

function match(text, extra = []) {
  const parser = new Parser();
  parser.parseFile(text, "standalone.ts", true);
  for (const [path, content] of extra) parser.parseFile(content, path, false);
  return [...structuralScans(parser)];
}
assert.equal(match(source).length, 1);
assert.equal(match(source + "\nexport function unrelated(): i32 { return 7; }\n").length, 1);
for (const [a, b] of [
  ["nesting++", "nesting += 2"],
  ["i8x16.splat(34)", "i8x16.splat(44)"],
  ["slash > begin", "slash >= begin"],
  ["let nesting: i32", "let nesting: u32"],
  ["(cursor + 112)", "(cursor + 110)"],
  ["(cursor, 16)", "(cursor, 20)"],
]) {
  assert.ok(source.includes(a));
  assert.equal(match(source.replace(a, b)).length, 0);
}
const imported = 'import { delimiter as opener } from "./chars";\n' +
  source.replaceAll("folded == 91", "folded == opener");
assert.equal(match(imported, [["chars.ts", "export const delimiter = 91;"]]).length, 1);
assert.equal(match(imported, [["chars.ts", "export const delimiter = 90;"]]).length, 0);
assert.equal(match(source, [["shadow.ts", "@global function ctz<T>(n: T): T { return n; }"]]).length, 0);
const extra = source +
  "\nfunction extra(block: v128): i32 { const values: StaticArray<i32> = [1, , 3]; return values[0]; }\n";
assert.equal(match(extra).length, 1);

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
function build(name, profile = {}, native = true, flags = [], input = fixture) {
  const wasm = `${out}/${name}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    input, "--config", "none", "-O3", "--transform", "./transform",
    ...(native ? ["--enable", "simd"] : []), ...flags, "-o", wasm,
  ], { env: { ...env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", ...profile } });
  return wasm;
}
const plain = build("plain", { AS_SIMD_JSON_STRUCTURAL: "0" });
const native = build("default");
const words = build("default-words", {}, false);
const half = build("half", { AS_SIMD_JSON_STRUCTURAL: "half" });
const prefix = build("half-prefix", { AS_SIMD_JSON_STRUCTURAL: "half-prefix" });
const amd = build("amd-wago", { AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "wago" });
const shared = ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"];
const sharedDefault = build("shared", {}, true, shared);
const sharedControl = build("shared-off", { AS_SIMD_JSON_STRUCTURAL: "0" }, true, shared);
for (const file of [native, half, prefix, amd])
  assert.notDeepEqual(readFileSync(file), readFileSync(plain), file);
assert.deepEqual(readFileSync(sharedDefault), readFileSync(sharedControl));

const pair = `${out}/two.ts`;
const importName = 'export { scanComposite as scanSecond } from "../../corpora/json-as/structural/standalone";\n';
writeFileSync(pair, importName + source);
const multiple = build("two", { AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "wago" }, true, [], pair);
const extraInput = `${out}/unprintable.ts`;
writeFileSync(extraInput, extra);
const extraModule = build("unprintable", {}, true, [], extraInput);

const variants = await Promise.all([plain, native, words, half, prefix, amd, sharedDefault, multiple, extraModule].map(async wasm => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(wasm));
  const base = api.memory.grow(2) * 65536;
  return { api, base };
}));

function compare(text, declared = text.length * 2, edge = false, expected) {
  const bytes = Buffer.from(text, "utf16le");
  const results = variants.map(({ api, base }) => {
    const cap = api.memory.buffer.byteLength;
    const pointer = edge ? cap - bytes.length : base + 3;
    new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes);
    const get = scan => {
      try {
        const end = scan(pointer, pointer + declared);
        return end ? end - pointer : 0;
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        return "trap";
      }
    };
    const result = get(api.scanComposite);
    if (api.scanSecond) assert.equal(get(api.scanSecond), result);
    assert.equal(api.memory.buffer.byteLength, cap);
    return result;
  });
  if (expected !== undefined) assert.equal(results[0], expected);
  for (const result of results) assert.equal(result, results[0], JSON.stringify(text.slice(0, 60)));
}
for (let lane = 0; lane < 130; lane++) {
  for (const count of [0, 1, 2, 3, 31, 32, 63, 64, 65, 129]) {
    const text = '[{"' + "a".repeat(lane) + "\\".repeat(count) + '"}] {}{}[]' + "x".repeat(190);
    compare(text);
    compare(text, text.length * 2, true);
  }
}
for (let lane = 0; lane < 64; lane++) {
  const text = "[" + "x".repeat(32 + lane) + "]";
  compare(text);
  compare(text, 132, true);
  compare(text, text.length * 2 - 1, true);
}
const broken = "[0]" + " ".repeat(37);
compare(broken, 132, true, "trap");
const escaped = JSON.stringify([["[", 'foo"\\bar'], ["}", "\ud800"]]);
compare(escaped + " ".repeat(150), (escaped.length + 150) * 2, false, escaped.length * 2);
for (const { api } of variants) {
  const bytes = new Uint8Array(api.memory.buffer);
  bytes.fill(65);
  new DataView(bytes.buffer).setUint16(bytes.length - 4, 93, true);
  assert.equal(api.scanComposite(0xfffffffe, bytes.length + 128), bytes.length - 2);
}
console.log("Structural scanners matched renamed code, exact root ends, odd escape runs, and memory traps.");
