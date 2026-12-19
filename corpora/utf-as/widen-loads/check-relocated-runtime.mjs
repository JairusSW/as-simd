import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

mkdirSync("build", { recursive: true });
const dir = mkdtempSync(resolve("build/utf-relocated-"));
const asc = resolve("node_modules/.bin/asc");
const transform = resolve("transform/lib/index.js");
const utfSource = resolve(process.argv[2] ?? "../utf-as");

try {
  const packageDir = dir + "/node_modules/renamed-utf";
  cpSync(utfSource + "/assembly/utf", packageDir + "/assembly/utf", { recursive: true });
  writeFileSync(packageDir + "/package.json", '{"name":"renamed-utf","version":"0.0.0"}');
  writeFileSync(dir + "/main.ts", `
import { utf8_to_utf16le } from "renamed-utf/assembly/utf/utf8";
export function decode(src: usize, len: i32, dst: usize): i32 {
  return utf8_to_utf16le(src, len, dst);
}
`);
  const common = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
  for (const [name, prefix] of [["control", "0"], ["optimized", "dot"]]) {
    execFileSync(asc, ["main.ts", "--config", "none", "-O3", "--enable", "simd", "--exportRuntime",
      "--transform", transform, "-o", name + ".wasm"], {
      cwd: dir,
      env: { ...common, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
        AS_SIMD_UTF_SUPPLEMENTARY: prefix, AS_SIMD_UTF_SUPPLEMENTARY_GATE: "sampled",
        AS_SIMD_UTF_ENCODE_SUPPLEMENTARY: "0", AS_SIMD_UTF_ENCODE_BMP: "0",
        AS_SIMD_UTF_ENCODE_MASKS: "0", AS_SIMD_UTF16_LENGTH: "0",
        AS_SIMD_UTF_CONTINUATION: "0", AS_SIMD_UTF_FIXED_WIDTH: "0" },
      stdio: "inherit",
    });
  }
  const binaries = ["control", "optimized"].map(name => readFileSync(`${dir}/${name}.wasm`));
  assert.notDeepEqual(binaries[0], binaries[1]);
  const modules = await Promise.all(binaries.map(async binary => {
    const { instance } = await WebAssembly.instantiate(binary, { env: { abort() { throw Error("abort"); } } });
    instance.exports.memory.grow(1);
    return instance.exports;
  }));

  function compare(input, src, dst, len = input.length) {
    const observed = modules.map(api => {
      const memory = Buffer.from(api.memory.buffer);
      const page = memory.subarray(-65536);
      page.fill(0x5a);
      input.copy(page, src);
      const base = memory.length - page.length;
      let result;
      try {
        result = api.decode(base + src, len, base + dst);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        result = "trap";
      }
      return [result, Buffer.from(page)];
    });
    assert.deepEqual(observed[1], observed[0], `src=${src} dst=${dst} len=${len}`);
  }

  for (const input of ["ASCII".repeat(100), "ࠀ世界字".repeat(100), "😀".repeat(100),
    "ASCII".repeat(20) + "😀世界".repeat(40), "\ufffd".repeat(100)]) {
    const bytes = Buffer.from(input);
    compare(bytes, 3, 4097);
    compare(bytes, 19, 21);
  }
  const malformed = Buffer.from("e88041".repeat(100), "hex");
  compare(malformed, 3, 4097);
  compare(malformed, 65536 - malformed.length, 1025, malformed.length + 32);
  console.log("Relocated UTF SIMD source matched outputs, overlaps, and trap prefixes.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
