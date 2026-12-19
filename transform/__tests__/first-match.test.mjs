import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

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

const scheduled = [];
for (const mode of ["hybrid", "hybrid-mask", "stream", "narrow-run", "page", "page-pair", "page-pair-once"]) {
  const path = compile(intervals, "interval-" + mode, flags, { ...intervalProfile, AS_SIMD_JSON_DIGITS: mode });
  const bodies = readFileSync(path + ".wat", "utf8").split(/^ \(func /m);
  const findBody = name => bodies.find(part => part.startsWith(`$${intervals.slice(0, -3)}/${name} `));
  const narrow = mode === "narrow-run" || mode.startsWith("page-pair");
  assert.match(findBody("codeUnitRun"), /v128\.load/);
  if (narrow) {
    assert.match(findBody("codeUnitRun"), /i8x16\.narrow_i16x8_u/);
    assert.doesNotMatch(findBody("taggedRun"), /v128\.load/);
  } else {
    assert.match(findBody("channelRun"), /i8x16\.gt_u/);
    assert.match(findBody("taggedRun"), /i32x4\.gt_u/);
  }
  assert.doesNotMatch(findBody("wrappedInterval"), /v128\.load/);
  scheduled.push(path + ".wasm");
}
const alternateInduction = out + "/interval-induction.ts";
const originalIntervals = readFileSync(intervals, "utf8");
assert.ok(originalIntervals.includes("while (count >= 8)"));
assert.ok(originalIntervals.includes("cursor += 8;\n    count -= 8;"));
writeFileSync(alternateInduction, originalIntervals
  .replace("while (count >= 8)", "while (usize(8) <= count)")
  .replace("cursor += 8;\n    count -= 8;", "count = count - 8;\n    cursor = cursor + 8;"));
const inductionPlain = compile(alternateInduction, "interval-induction-plain", []);
const inductionAuto = compile(alternateInduction, "interval-induction-auto", flags, intervalProfile);
const inductionBody = readFileSync(inductionAuto + ".wat", "utf8").split(/^ \(func /m)
  .find(body => body.includes("/interval-induction/codeUnitRun "));
assert.match(inductionBody, /i16x8\.gt_u/);
assert.equal(inductionBody.slice(inductionBody.indexOf("\n")),
  interval("codeUnitRun").slice(interval("codeUnitRun").indexOf("\n")));
assert.notDeepEqual(readFileSync(inductionAuto + ".wasm"), readFileSync(inductionPlain + ".wasm"));
scheduled.push(inductionPlain + ".wasm", inductionAuto + ".wasm");
const swappedInduction = out + "/interval-swapped-induction.ts";
writeFileSync(swappedInduction, originalIntervals
  .replace("while (count >= 8)", "while (usize(8) <= count)")
  .replace("cursor += 8;\n    count -= 8;", "count -= 8;\n    cursor = usize(8) + cursor;"));
const swappedAuto = compile(swappedInduction, "interval-swapped-induction-auto", flags, intervalProfile);
const swappedBody = readFileSync(swappedAuto + ".wat", "utf8").split(/^ \(func /m)
  .find(body => body.includes("/interval-swapped-induction/codeUnitRun "));
assert.match(swappedBody, /i16x8\.gt_u/);
assert.equal(swappedBody.slice(swappedBody.indexOf("\n")),
  interval("codeUnitRun").slice(interval("codeUnitRun").indexOf("\n")));
scheduled.push(swappedAuto + ".wasm");
const wagoProfile = { AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "wago" };
const wagoAuto = compile(intervals, "interval-wago-auto", flags, { ...wagoProfile, AS_SIMD_JSON_DIGITS: undefined });
const wagoPair = compile(intervals, "interval-wago-pair", flags, { ...wagoProfile, AS_SIMD_JSON_DIGITS: "page-pair-once" });
assert.deepEqual(readFileSync(wagoAuto + ".wasm"), readFileSync(wagoPair + ".wasm"));
assert.match(readFileSync(wagoAuto + ".wat", "utf8"), /i8x16\.narrow_i16x8_u/);
scheduled.push(wagoAuto + ".wasm");

const nearSaturation = out + "/interval-saturation.ts";
writeFileSync(nearSaturation, readFileSync(intervals, "utf8").replace(/\bcursor\b/g, "mask")
  .replace("0x0030_0030_0030_0030", "0x00f6_00f6_00f6_00f6")
  .replace("load<u16>(mask) - 48", "load<u16>(mask) - 246"));
const saturated = compile(nearSaturation, "interval-saturated-pair", flags,
  { ...intervalProfile, AS_SIMD_JSON_DIGITS: "page-pair" });
assert.doesNotMatch(readFileSync(saturated + ".wat", "utf8"), /i8x16\.narrow_i16x8_u/);
const namedMask = compile(nearSaturation, "interval-mask-cursor", flags,
  { ...intervalProfile, AS_SIMD_JSON_DIGITS: "hybrid-mask" });
const { instance: { exports: maskApi } } = await WebAssembly.instantiate(readFileSync(namedMask + ".wasm"));
const maskStart = maskApi.memory.grow(1) * 65536 + 1;
const maskData = new DataView(maskApi.memory.buffer);
for (let lane = 0; lane < 24; lane++) maskData.setUint16(maskStart + 2 * lane, 255, true);
maskData.setUint16(maskStart + 14, 256, true);
assert.equal(maskApi.codeUnitRun(maskStart, maskStart + 48), maskStart + 14);
maskData.setUint16(maskStart + 14, 255, true);
maskData.setUint16(maskStart + 30, 256, true);
assert.equal(maskApi.codeUnitRun(maskStart, maskStart + 48), maskStart + 30);

execFileSync(process.execPath, ["corpora/first-match/check-intervals.mjs",
  intervalsPlain + ".wasm", intervalsAuto + ".wasm", intervalsShared + ".wasm", ...scheduled], { stdio: "inherit" });
