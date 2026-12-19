import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const root = "build/pointwise-logic";
const source = "corpora/pointwise-logic/index.ts";
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
mkdirSync(root, { recursive: true });
const plain = `${root}/plain.wasm`;
execFileSync("node_modules/.bin/asc", [source, "--config", "none", "--enable", "simd", "-O3",
  "--exportRuntime", "-o", plain], { env, stdio: "inherit" });
const paths = [plain];
for (const [arch, engine] of [[undefined, undefined],
  ...["arm64", "x64"].flatMap(arch => ["v8", "jsc", "wago"].map(engine => [arch, engine]))]) {
  const dir = `${root}/${arch ? `${arch}-${engine}` : "portable"}`;
  mkdirSync(dir, { recursive: true });
  for (const profile of ["control", "word", "auto"]) {
    const path = `${dir}/${profile}.wasm`;
    execFileSync("node_modules/.bin/asc", [source, "--config", "none", "--disable", "simd", "-O3",
      "--transform", "./transform", "--exportRuntime", "-o", path], {
      env: { ...env, ...(arch ? { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine } : {}),
        ...(profile === "auto" ? {} : { AS_SIMD_WORD_CURSOR_MAPS: profile === "control" ? "0" : "word" }) },
      stdio: "inherit",
    });
    execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", path]);
    paths.push(path);
  }
  const auto = readFileSync(`${dir}/auto.wasm`);
  if (arch === "arm64" && engine === "wago") {
    assert.notDeepEqual(auto, readFileSync(`${dir}/control.wasm`), dir);
    assert.notDeepEqual(auto, readFileSync(`${dir}/word.wasm`), dir);
  } else {
    const chosen = engine === "wago" ? "word" : "control";
    assert.deepEqual(auto, readFileSync(`${dir}/${chosen}.wasm`), dir);
  }
}
execFileSync(process.execPath, ["corpora/pointwise-logic/check.mjs", ...paths], { stdio: "inherit" });
