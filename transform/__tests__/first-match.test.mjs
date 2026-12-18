import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/first-match-tests";
mkdirSync(out, { recursive: true });
function compile(src, name, flags, env = {}) {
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
      env: { ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_GROUP_SCANS: "1", ...env },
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

const view = new DataView(e.memory.buffer);
const end = p + 256;
const wat = readFileSync(fixture + ".wat", "utf8");
assert.match(wat, /i8x16\.narrow_i16x8_u/);
for (const k of [0, 1, 34, 92, 254, 255]) {
  for (let i = 0; i < 128; i++) {
    bytes.fill(65, p, end);
    view.setUint16(p + 2 * i, k, true);
    assert.equal(
      e.quoteOrSlash(p, end),
      k === 34 || k === 92 ? p + 2 * i : end,
    );
    assert.equal(
      e.endpointNeedles(p, end),
      k === 0 || k === 255 ? p + 2 * i : end,
    );
  }
}
for (let k = 0; k < 65536; k++) {
  view.setUint16(p + 96, k, true);
  assert.equal(e.quoteOrSlash(p, end), k === 34 || k === 92 ? p + 96 : end);
}
for (let i = 0; i < 128; i++) view.setUint16(p + i * 2, 300 + i, true);
for (let n = 0; n <= 16; n++)
  assert.equal(e.observedVector(p, p + n * 16), n ? 300 + 8 * (n - 1) : 74);

const intervals = "corpora/first-match/intervals.ts";
const intervalProfile = { AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_JSON_DIGITS: "page-once" };
const intervalsPlain = compile(intervals, "interval-plain", []);
const intervalsAuto = compile(intervals, "interval-auto", flags, intervalProfile);
const intervalsShared = compile(intervals, "interval-shared", [
  ...flags, "--enable", "threads", "--sharedMemory", "--maximumMemory", "8",
], intervalProfile);
const intervalBodies = readFileSync(intervalsAuto + ".wat", "utf8").split(/^ \(func /m);
const interval = name => intervalBodies.find(part => part.startsWith(`$${intervals.slice(0, -3)}/${name} `));
for (const [name, op] of [["channelRun", /i8x16\.gt_u/], ["codeUnitRun", /i16x8\.gt_u/], ["taggedRun", /i32x4\.gt_u/]])
  assert.match(interval(name), op);
assert.doesNotMatch(interval("wrappedInterval"), /v128\.load/);
assert.doesNotMatch(readFileSync(intervalsShared + ".wat", "utf8"), /v128\.load/);
execFileSync(process.execPath, ["corpora/first-match/check-intervals.mjs",
  intervalsPlain + ".wasm", intervalsAuto + ".wasm", intervalsShared + ".wasm"], { stdio: "inherit" });
