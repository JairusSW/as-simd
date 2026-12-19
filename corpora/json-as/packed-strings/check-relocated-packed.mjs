import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { schedulePackedJsonStrings, scheduleJsonEscapeResume } from "../../../transform/lib/packed-json-strings.js";

const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const revision = process.env.JSON_PACKED_REVISION ?? "05a114f0f7223ee59513ea6c56a856933496fa58";
const source = file => execFileSync("git", ["-C", checkout, "show", `${revision}:${file}`], { encoding: "utf8" });
const writer = source("assembly/serialize/simd/string.ts");
const chars = source("assembly/custom/chars.ts");

function match(root, file, text = writer, delimiters = chars, schedule = "packed") {
  const parser = new Parser();
  parser.parseFile(text, `${root}/assembly/serialize/simd/${file}.ts`, false);
  parser.parseFile(delimiters, `${root}/assembly/custom/chars.ts`, false);
  return schedule === "packed" ? schedulePackedJsonStrings(parser, "quoted") :
    scheduleJsonEscapeResume(parser, "both");
}

for (const schedule of ["packed", "resume"]) {
  assert.equal(match("~lib/json-as", "string", writer, chars, schedule), true);
  assert.equal(match("~lib/renamed-json", "writer", writer, chars, schedule), true);
  assert.equal(match("~lib/renamed-json", "writer", writer + "\nconst unrelated = 1;\n", chars, schedule), true);
}
const changedShort = writer.replace("while (src < srcEnd)", "while (src <= srcEnd)");
assert.notEqual(changedShort, writer);
assert.equal(match("~lib/renamed-json", "writer", changedShort), false);
const changedDelimiters = chars.replace("BACK_SLASH = 92", "BACK_SLASH = 93");
assert.notEqual(changedDelimiters, chars);
assert.equal(match("~lib/renamed-json", "writer", writer, changedDelimiters), false);
const resumeBody = writer.lastIndexOf("if (v128.any_true(special)) break;");
assert.ok(resumeBody > 0);
const changedResume = writer.slice(0, resumeBody) +
  writer.slice(resumeBody).replace("if (v128.any_true(special)) break;", "if (v128.any_true(special)) return src;");
assert.notEqual(changedResume, writer);
assert.equal(match("~lib/renamed-json", "writer", changedResume, chars, "resume"), false);

if (process.argv[2]) {
  const out = resolve(process.argv[2]);
  const upstream = out + "/upstream";
  const renamedWriter = upstream + "/assembly/serialize/simd/writer.ts";
  const renamedEntry = out + "/models/raw-renamed.ts";
  const wasm = out + "/arm64/v8/raw-renamed-quoted.wasm";
  assert.ok(!existsSync(renamedWriter) && !existsSync(renamedEntry) && !existsSync(wasm));
  try {
    copyFileSync(upstream + "/assembly/serialize/simd/string.ts", renamedWriter);
    writeFileSync(renamedEntry, readFileSync(out + "/models/raw.ts", "utf8")
      .replace("/serialize/simd/string", "/serialize/simd/writer"));
    const result = spawnSync(resolve("node_modules/.bin/asc"), [renamedEntry, "--config", "none",
      "--enable", "simd", "-O3", "--exportRuntime", "--transform", upstream + "/transform",
      "--transform", resolve("transform"), "-o", wasm], { encoding: "utf8",
      env: { ...process.env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
        AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_PACKED_JSON_STRINGS: "quoted",
        AS_SIMD_OPTIMIZE_DEBUG: "1" } });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /packed bounds-checked JSON string copies/);
    execFileSync(process.execPath, ["corpora/json-as/packed-strings/check.mjs", "--range",
      out + "/arm64/v8/raw-control.wasm", wasm], { stdio: "inherit" });
  } finally {
    for (const file of [renamedWriter, renamedEntry, wasm]) rmSync(file, { force: true });
  }
}

console.log("Packed JSON schedules follow proven source declarations across package paths.");
