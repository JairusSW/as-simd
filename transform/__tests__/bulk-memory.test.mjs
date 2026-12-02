import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/bulk-memory-tests";
mkdirSync(out, { recursive: true });
function compile(name, flags) {
  const path = out + "/" + name;
  execFileSync(
    "node_modules/.bin/asc",
    [
      "corpora/bulk-memory/plain.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      ...flags,
      "-o",
      path + ".wasm",
      "-t",
      path + ".wat",
    ],
    {
      env: { ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_BULK_MEMORY: "1" },
    },
  );
  return readFileSync(path + ".wat", "utf8");
}
compile("plain", []);
const flags = ["--transform", "./transform"];
const optimized = compile("auto", flags);
assert.match(optimized, /memory\.copy/);
assert.equal(optimized.match(/memory\.fill/g)?.length, 2);
for (const [name, extra] of [
  ["shared", ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"]],
  ["no-bulk", ["--disable", "bulk-memory"]],
]) {
  assert.doesNotMatch(
    compile(name, [...flags, ...extra]),
    /memory\.(?:copy|fill)/,
  );
}
execFileSync(
  process.execPath,
  [
    "corpora/bulk-memory/run.mjs",
    out + "/plain.wasm",
    out + "/auto.wasm",
    "--verify",
  ],
  { stdio: "inherit" },
);
