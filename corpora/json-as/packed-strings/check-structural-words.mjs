import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { lowerJsonStringWords } from "../../../transform/lib/json-string-words.js";

const upstream = resolve(process.argv[2] ?? "build/json-packed-strings/upstream");
const string = readFileSync(upstream + "/assembly/serialize/simd/string.ts", "utf8");
const chars = readFileSync(upstream + "/assembly/custom/chars.ts", "utf8");

function match(root, stringText = string, charsText = chars) {
  const parser = new Parser();
  parser.parseFile(stringText, root + "/assembly/serialize/simd/string.ts", false);
  parser.parseFile(charsText, root + "/assembly/custom/chars.ts", false);
  return lowerJsonStringWords(parser, "clean");
}

assert.equal(match("~lib/json-as"), true);
assert.equal(match("~lib/renamed-json"), true);
assert.equal(match("~lib/renamed-json", string + "\nconst unrelated: u32 = 1;\n"), true);
const alteredString = string.replace("srcSize >= 16", "srcSize >= 17");
assert.notEqual(alteredString, string);
assert.equal(match("~lib/renamed-json", alteredString), false);
const alteredChars = chars.replace("BACK_SLASH = 92", "BACK_SLASH = 93");
assert.notEqual(alteredChars, chars);
assert.equal(match("~lib/renamed-json", string, alteredChars), false);

if (process.argv[3]) {
  const out = resolve(process.argv[3]);
  const arch = process.argv[4] ?? "arm64";
  assert.ok(arch === "arm64" || arch === "x64");
  const writer = upstream + "/assembly/serialize/simd/writer.ts";
  const fixture = out + "/raw-renamed.ts";
  const wasm = out + "/modules/raw-renamed-clean.wasm";
  assert.ok(!existsSync(writer) && !existsSync(fixture) && !existsSync(wasm));
  try {
    copyFileSync(upstream + "/assembly/serialize/simd/string.ts", writer);
    writeFileSync(fixture, readFileSync(out + "/raw.ts", "utf8")
      .replaceAll("/serialize/simd/string", "/serialize/simd/writer"));
    const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
    const result = spawnSync(resolve("node_modules/.bin/asc"), [fixture, "--config", "none", "-O3",
      "--exportRuntime", "--transform", upstream + "/transform", "--transform", resolve("transform"),
      "-o", wasm], { encoding: "utf8", env: { ...clean, JSON_MODE: "SIMD", JSON_STRICT: "true",
        JSON_CACHE: "0", AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: "wago",
        AS_SIMD_JSON_STRING_WORDS: "clean", AS_SIMD_OPTIMIZE_DEBUG: "1" } });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /lowered JSON string copies/);
    execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", wasm], { stdio: "inherit" });
    execFileSync(process.execPath, ["corpora/json-as/packed-strings/check.mjs", "--range",
      out + "/modules/raw-0.wasm", wasm], { stdio: "inherit" });
  } finally {
    rmSync(writer, { force: true });
    rmSync(fixture, { force: true });
    rmSync(wasm, { force: true });
  }
}
console.log("Packed JSON word matching follows proven imports across package paths and rejects changed operations.");
