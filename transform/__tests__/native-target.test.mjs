import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
const out = "build/native-target-tests";
mkdirSync(out, { recursive: true });
function compile(target, arithmetic = "0", batch) {
  const file = out + "/" + target + "-" + arithmetic + (batch === undefined ? "" : "-batch-" + batch) + ".wasm";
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
    { env: {
      ...process.env,
      AS_SIMD_TARGET: target,
      AS_SIMD_WORD_ARITHMETIC: arithmetic,
      AS_SIMD_ENGINE: undefined,
      AS_SIMD_BATCH_SINGLE: batch,
    } },
  );
  return readFileSync(file);
}
assert.deepEqual(compile("native"), compile(process.arch));
assert.deepEqual(compile("native", "1"), compile("native"));
if (["x64", "arm64"].includes(process.arch))
  assert.notDeepEqual(
    compile("native"),
    compile(process.arch === "x64" ? "arm64" : "x64"),
  );
assert.notDeepEqual(compile("arm64"), compile("arm64", "0", "0"));
assert.notDeepEqual(compile("x64"), compile("x64", "0", "0"));
execFileSync(process.execPath, ["corpora/cohort/check-cheap-scanner.mjs",
  out + "/x64-0-batch-0.wasm", out + "/x64-0.wasm"]);
for (const batch of ["0", undefined]) {
  execFileSync("node_modules/.bin/asc", ["corpora/cohort/cheap-scanners.ts", "--config", "none",
    "--enable", "simd", "-O3", "--transform", "./transform", "-o",
    out + "/cheap-" + (batch ?? "auto") + ".wasm"], {
    env: { ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: undefined,
      AS_SIMD_WORD_ARITHMETIC: "0", AS_SIMD_BATCH_SINGLE: batch },
  });
}
execFileSync(process.execPath, ["corpora/cohort/check-independent-scanners.mjs",
  out + "/cheap-0.wasm", out + "/cheap-auto.wasm"]);
console.log(
  "The native profile matched the explicit " + process.arch + " cohort build; ARM64 and AMD64 retain their measured scanner batches.",
);
