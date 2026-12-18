import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve("build");
mkdirSync(root, { recursive: true });
const dir = mkdtempSync(root + "/utf-swar-alpha-");
const fixture = resolve("corpora/utf-as/native-simdutf/swar-proof");
const asc = resolve("node_modules/.bin/asc");
const transform = resolve("transform/lib/index.js");

try {
  const utf = dir + "/node_modules/renamed-utf/assembly/utf";
  mkdirSync(utf, { recursive: true });
  copyFileSync(fixture + "/utf8.ts", utf + "/utf8.ts");
  const original = readFileSync(fixture + "/utf8_swar.ts", "utf8");
  writeFileSync(utf + "/utf8_swar.ts", original.replace(/\bout\b/g, "cursor"));
  writeFileSync(dir + "/node_modules/renamed-utf/package.json", '{"name":"renamed-utf","version":"0.0.0"}');
  writeFileSync(dir + "/main.ts", `
import { utf8_to_utf16le_swar, utf16le_to_utf8_swar } from "renamed-utf/assembly/utf/utf8_swar";
export function decode(src: usize, len: i32, dst: usize): i32 {
  return utf8_to_utf16le_swar(src, len, dst);
}
export function encode(src: usize, len: i32, dst: usize): i32 {
  return utf16le_to_utf8_swar(src, len, dst);
}
`);
  for (const [name, mode] of [["control", "0"], ["optimized", "bmp-entry"]])
    execFileSync(asc, ["main.ts", "--config", "none", "-O3", "--disable", "simd", "--exportRuntime",
      "--transform", transform, "-o", name + ".wasm"], {
      cwd: dir, env: { ...process.env, AS_SIMD_UTF_SWAR_TRANSCODE: mode, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "wago" },
      stdio: "inherit",
    });
  const binaries = ["control", "optimized"].map(name => readFileSync(`${dir}/${name}.wasm`));
  assert.notDeepEqual(binaries[0], binaries[1]);
  const modules = await Promise.all(binaries.map(async binary => {
    const { instance } = await WebAssembly.instantiate(binary, { env: { abort() { throw Error("abort"); } } });
    instance.exports.memory.grow(1);
    return instance.exports;
  }));

  function compare(decode, input, src, dst, len) {
    const observed = modules.map(api => {
      const memory = Buffer.from(api.memory.buffer);
      const page = memory.subarray(-65536);
      page.fill(0x5a);
      input.copy(page, src);
      const offset = memory.length - page.length;
      let result;
      try {
        result = (decode ? api.decode : api.encode)(offset + src, len, offset + dst);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        result = "trap";
      }
      return [result, Buffer.from(page)];
    });
    assert.deepEqual(observed[1], observed[0], `${decode ? "decode" : "encode"} src=${src} dst=${dst}`);
  }

  for (const value of ["ࠀ世界字".repeat(32), "ASCII".repeat(8) + "ࠀ世界字".repeat(24), "😀".repeat(16)]) {
    const utf8 = Buffer.from(value), utf16 = Buffer.from(value, "utf16le");
    for (const [src, dst] of [[3, 4097], [19, 21], [65536 - utf8.length, 1025]])
      compare(true, utf8, src, dst, utf8.length);
    for (const [src, dst] of [[5, 4099], [19, 21], [65536 - utf16.length, 1025]])
      compare(false, utf16, src, dst, utf16.length / 2);
  }
  const invalid = Buffer.from("e88041".repeat(16), "hex");
  compare(true, invalid, 3, 1025, invalid.length);
  compare(true, invalid, 65536 - invalid.length, 1025, invalid.length + 32);
  console.log("Renamed SWAR locals preserve outputs, partial writes, overlap, and traps.");
} finally {
  rmSync(dir, { recursive: true });
}
