import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/raster-mixed-auto/check";
mkdirSync(out, { recursive: true });
const modules = [];
const kernels = ["readOnly", "writesMemory", "changesPointer"];
for (const mode of ["0", "1", "early", "batch"]) {
  const wasm = out + "/" + mode + ".wasm";
  const wat = out + "/" + mode + ".wat";
  execFileSync("node_modules/.bin/asc", [
    "corpora/horizontal-sum/mixed-byte-sum-check.ts", "--config", "none", "--enable", "simd",
    "--runtime", "stub", "-O3", "--transform", "./transform", "-o", wasm, "-t", wat,
  ], { env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "jsc", AS_SIMD_MIXED_BYTE_SUM: mode } });
  if (mode !== "0") {
    const listing = readFileSync(wat, "utf8");
    for (const name of kernels) {
      const start = listing.indexOf("/" + name + " (param");
      assert.ok(start >= 0, name);
      const body = listing.slice(start, listing.indexOf("\n )", start));
      if (name === "readOnly") assert.match(body, /i64\.load offset=9/);
      if (name === "writesMemory") assert.doesNotMatch(body, /i64\.load/, name);
    }
  }
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(wasm), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  modules.push(api);
}

for (const api of modules) api.memory.grow(1);
const size = modules[0].memory.buffer.byteLength;
const base = size - 65536;
for (const name of kernels) {
  const cases = [[base + 1, base + 256, base + 513, 0],
    [base + 1, base + 256, base + 513, 11], [base + 1, base + 9, base + 9, 11],
    [base + 1, base + 1024, base + 2048, 16, true],
    [base + 1, base + 1024, base + 2048, 17, true],
    [size - 33, base + 256, base + 513, 3], [base + 1, size - 33, base + 513, 3]];
  for (const [a, b, dst, blocks, maximum] of cases) {
    const result = modules.map(api => {
      const page = new Uint8Array(api.memory.buffer, base);
      if (maximum) page.fill(255);
      else for (let i = 0; i < page.length; ++i) page[i] = i * 113 + (i >> 4);
      let trapped = false;
      try { api[name](dst, a, b, blocks); }
      catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return { trapped, page: page.slice() };
    });
    for (const candidate of result.slice(1))
      assert.deepEqual(candidate, result[0], name + " blocks=" + blocks);
  }
}
console.log("Mixed byte sums preserve saved vectors, aliasing, and writes before traps.");

const raster = "corpora/horizontal-sum/scene-schedule.ts";
const preset = { v8: "0", jsc: "1", wago: "0" };
for (const [engine, expected] of Object.entries(preset)) {
  const compile = mode => {
    const wasm = `${out}/raster-${engine}-${mode ?? "default"}.wasm`;
    const env = { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: engine };
    if (mode === undefined) delete env.AS_SIMD_MIXED_BYTE_SUM;
    else env.AS_SIMD_MIXED_BYTE_SUM = mode;
    execFileSync("node_modules/.bin/asc", [
      raster, "--config", "none", "--enable", "simd", "-O3", "--exportRuntime", "--transform", "./transform",
      "--use", "HAND=0", "--use", "SCENE_GP_LIGHT=0", "--use", "SCENE_SKIP_EQUAL=0", "-o", wasm,
    ], { env, stdio: "inherit" });
    return readFileSync(wasm);
  };
  const automatic = compile(undefined);
  assert.deepEqual(automatic, compile(expected), engine);
  if (engine === "jsc") assert.notDeepEqual(automatic, compile("0"), engine);
}
console.log("ARM64 JavaScriptCore selects the measured mixed raster schedule. V8 and Wago select the SIMD schedule.");
