import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/first-match-tests";
mkdirSync(out, { recursive: true });
function compile(src, name, flags) {
  const base = out + "/" + name;
  execFileSync(
    "node_modules/.bin/asc",
    [
      src,
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      ...flags,
      "-o",
      base + ".wasm",
      "-t",
      base + ".wat",
    ],
    {
      env: { ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_GROUP_SCANS: "1" },
    },
  );
  return base;
}
const plain = compile("corpora/first-match/plain.ts", "plain", []);
const flags = ["--transform", "./transform"];
const auto = compile("corpora/first-match/plain.ts", "auto", flags);
const shared = compile("corpora/first-match/plain.ts", "shared", [
  ...flags,
  "--enable",
  "threads",
  "--sharedMemory",
  "--maximumMemory",
  "8",
]);
assert.match(readFileSync(auto + ".wat", "utf8"), /as-simd-scan/);
assert.doesNotMatch(readFileSync(shared + ".wat", "utf8"), /as-simd-scan/);
execFileSync(
  process.execPath,
  ["corpora/first-match/run.mjs", plain + ".wasm", auto + ".wasm", "--verify"],
  { stdio: "inherit" },
);
const fixture = compile(
  "transform/__tests__/first-match-fixture.ts",
  "inclusive",
  flags,
);
assert.match(readFileSync(fixture + ".wat", "utf8"), /as-simd-scan/);
const {
  instance: { exports: e },
} = await WebAssembly.instantiate(readFileSync(fixture + ".wasm"));
const p = e.memory.grow(1) * 65536 + 1;
const bytes = new Uint8Array(e.memory.buffer);
for (let i = -2; i < 256; i += 2) {
  bytes.fill(0, p, p + 256);
  if (i >= 0) bytes[p + i] = 92;
  assert.equal(e.stopAtSlash(p, p + 240), p + (i < 0 ? 256 : i & ~15));
}
bytes.fill(0, p, p + 256);
assert.equal(e.lastMask(p, p), 123);
assert.equal(e.lastMask(p, p + 256), 0);
for (let i = 0; i < 256; i++) {
  bytes[p + i] = 128;
  assert.equal(e.lastMask(p, p + 256), 1 << (i % 16));
  bytes[p + i] = 0;
}
