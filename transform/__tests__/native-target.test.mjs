import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
const out = "build/native-target-tests";
mkdirSync(out, { recursive: true });
function compile(target) {
  const file = out + "/" + target + ".wasm";
  execFileSync(
    "node_modules/.bin/asc",
    [
      "corpora/applications/index.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      "--transform",
      "./transform",
      "-o",
      file,
    ],
    { env: { ...process.env, AS_SIMD_TARGET: target } },
  );
  return readFileSync(file);
}
assert.deepEqual(compile("native"), compile(process.arch));
if (["x64", "arm64"].includes(process.arch))
  assert.notDeepEqual(
    compile("native"),
    compile(process.arch === "x64" ? "arm64" : "x64"),
  );
console.log(
  "The native profile matched the explicit " + process.arch + " cohort build.",
);
