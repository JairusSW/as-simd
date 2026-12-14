import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const out = resolve("build/json-short-keys/check");
const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const words = process.argv.includes("--words");
const revision = words ? "4bbe5d86a339419289c652954e5c192b98e537f6" : "05a114f0f7223ee59513ea6c56a856933496fa58";
mkdirSync(out, { recursive: true });
const sources = execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", revision + ":assembly"], {
  encoding: "utf8",
}).trim().split("\n").filter(name => !name.startsWith("__")).map(name => "assembly/" + name);
const archive = execFileSync("git", ["-C", checkout, "archive", revision, ...sources, "lib", "transform", "package.json"],
  { maxBuffer: 16 * 1024 * 1024 });
execFileSync("tar", ["-xf", "-", "-C", out], { input: archive });
try {
  symlinkSync(checkout + "/node_modules", out + "/node_modules");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}
const cursor = out + "/assembly/deserialize/cursor.ts";
writeFileSync(cursor, readFileSync(cursor, "utf8") + `
export function testKey(start: usize, end: usize): usize {
  return skipCursorPlainKeyAndColon(start, end);
}
export function setKeyEvent(code: u16, value: u8): void {
  store<u8>(<usize>code + RAW_KEY_EVENT_TABLE, value);
}
`);
writeFileSync(out + "/entry.ts", 'export { testKey, setKeyEvent } from "./assembly/deserialize/cursor";\n');
const variants = [];
for (const mode of ["0", words ? "words" : "1"]) {
  const path = out + "/" + mode;
  execFileSync("node_modules/.bin/asc", [out + "/entry.ts", "--config", "none", "--enable", "simd",
    "--transform", out + "/transform", "--transform", "./transform", "-O3", "-o", path + ".wasm",
    "-t", path + ".wat"], { stdio: "inherit", env: {
      ...process.env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
      AS_SIMD_JSON_SHORT_KEYS: mode, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
    } });
  const bytes = readFileSync(path + ".wasm");
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const page = api.memory.grow(1) * 65536;
  variants.push({ api, page, bytes, memory: new DataView(api.memory.buffer) });
}
assert.notDeepEqual(variants[0].bytes, variants[1].bytes);

function check(codes, distance = 13, declared = 99, expected) {
  const actual = variants.map(({ api, page, memory }) => {
    const start = page + distance;
    for (let i = 0; i < codes.length && start + 2 * i + 2 <= memory.byteLength; ++i)
      memory.setUint16(start + 2 * i, codes[i], true);
    try {
      const result = api.testKey(start, start + declared) >>> 0;
      return result === 0 ? 0 : result - start;
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      return "trap";
    }
  });
  assert.equal(actual[1], actual[0], `key units ${codes}, location ${distance}, end ${declared}`);
  if (expected !== undefined) assert.equal(actual[0], expected);
}
for (let code = 0; code < 65536; ++code) {
  const valid = code >= 32 && code !== 34 && code !== 92;
  check([34, code, 34, 58, 48], 13, 99, valid ? 8 : undefined);
  check([34, code, 97, 34, 58, 48], 12, 99, valid ? 10 : undefined);
  check([34, 97, code, 34, 58, 48], 11, 99, valid ? 10 : undefined);
}
for (const length of [63, 64, 65, 66, 67, 96]) {
  for (const dist of [13, 65526, 65527, 65528, 65530, 65532]) {
    check([34, 0, 34, 58, 48], dist, length);
    check([34, 97, 34, 58, 48], dist, length);
    check([34, 97, 92, 34, 58, 48], dist, length);
  }
}
for (const code of [34, 97, 0x91d1, 0]) {
  const old = code === 34 ? 9 : code === 0 ? 1 : 0;
  for (const { api } of variants) api.setKeyEvent(code, old ^ 1);
  for (const key of [[97], [97, 98], [0x91d1], [0], [97, 0], [97, 0x91d1]])
    check([34, ...key, 34, 58, 48]);
  for (const { api } of variants) api.setKeyEvent(code, old);
}
if (words) {
  for (let length = 0; length <= 68; length++) {
    for (const offset of [0, 1, 13, 65456, 65468, 65469, 65472, 65473, 65531]) {
      const key = new Array(length).fill(97);
      for (const code of [0x91d1, 0, 34, 92]) {
        const position = length >> 1;
        check([34, ...key.slice(0, position), code, ...key.slice(position), 34, 58, 48], offset,
          Math.max(69, 2 * length + 8));
      }
    }
  }
  for (const { api } of variants) api.setKeyEvent(0x91d1, 1);
  for (let length = 0; length < 34; length++)
    check([34, ...new Array(length).fill(97), 0x91d1, 34, 58, 48], 13, 2 * length + 81);
}
console.log("Short-key probes matched every UTF-16 lane value, table mutations, and page boundaries.");
