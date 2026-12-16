import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { wordHelpers } from "../../transform/lib/word-helpers.js";
import { allocationCounter } from "../allocation-counter.mjs";

const parser = new Parser();
parser.parseFile(`
  function pick(v: v128): v128 {
    if (MODE == 3) return v128.not(v);
    return MODE ? v128.xor(v, v) : v128.or(v, v);
  }
  function shadowed(v: v128): v128 {
    const MODE = 3;
    if (MODE == 3) return v128.xor(v, v);
    return v;
  }
  function dynamic(v: v128): v128 {
    if (v128.any_true(v)) return v128.not(v);
    return v;
  }
  function wideFlag(v: v128): v128 {
    if (MODE == 0xffffffffffffffff) return v128.not(v);
    return v;
  }
`, "helper.ts", true);
for (const [flag, operator] of [[0, "or"], [1, "xor"], [3, "not"]]) {
  const helpers = wordHelpers(parser.sources[0], ["v128"], new Map([["MODE", String(flag)]]));
  assert.match(ASTBuilder.build(helpers.get("pick").result), new RegExp(`^v128\\.${operator}\\(`));
  assert.ok(!helpers.has("shadowed"));
  assert.ok(!helpers.has("dynamic"));
  assert.ok(!helpers.has("wideFlag"));
}

const root = "build/fingerprint-helper-branches";
mkdirSync(root, { recursive: true });
function compile(mode, profile) {
  const native = profile === "plain";
  const file = `${root}/${mode}-${profile}.wasm`;
  execFileSync("node", [
    "node_modules/assemblyscript/bin/asc.js", "corpora/map-fanout/fingerprint.ts",
    "--config", "none", native ? "--enable" : "--disable", "simd",
    "-O3", "--exportRuntime", "--use", "HAND=1", "--use", `SHIFTED=${mode}`,
    ...(native ? [] : ["--transform", "./transform"]), "-o", file,
  ], { env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
    AS_SIMD_WORD_HELPER_BRANCHES: profile === "prior" ? "0" : "1" } });
  return file;
}

for (const mode of [0, 3]) {
  const reference = compile(mode, "plain");
  const packed = compile(mode, "packed");
  execFileSync("node", ["corpora/map-fanout/check.mjs", "--owned-memory", reference, packed], {
    stdio: "inherit",
  });
  if (mode !== 0) continue;
  for (const [profile, file] of [["prior", compile(mode, "prior")], ["packed", packed]]) {
    const api = await allocationCounter(file);
    const span = 65536;
    const base = api.__pin(api.__new(span * 4, 1));
    for (const name of ["previewFingerprint", "mixFingerprint"]) {
      const before = api.allocations.value;
      api[name](base + span * 2, base + span * 3, base, base + span, span / 16);
      const count = api.allocations.value - before;
      if (profile === "packed") assert.equal(count, 0n, name);
      else assert.ok(count > 0n, name);
      console.log(`${profile} ${name} allocated ${count} objects per 64 KiB.`);
    }
  }
}

function compileRangeCaller(profile, simd, branches) {
  const file = `${root}/range-${profile}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    "corpora/mask-helpers/outside-ranges.ts", "--config", "none", "-O3", "--exportRuntime",
    "--use", "HAND_RANGE=0", simd ? "--enable" : "--disable", "simd",
    ...(simd ? [] : ["--transform", "./transform"]), "-o", file,
  ], { env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
    AS_SIMD_WORD_RANGES: "1", AS_SIMD_GENERAL_WORD_RANGES: "1", AS_SIMD_UNSIGNED_RANGES: "1",
    AS_SIMD_RANGE_POPCOUNT: "1", AS_SIMD_WORD_HELPER_BRANCHES: branches } });
  return file;
}
const rangeReference = compileRangeCaller("native", true, "1");
const rangeBoxed = compileRangeCaller("boxed", false, "0");
const rangePacked = compileRangeCaller("packed", false, "1");
execFileSync("node", ["corpora/check.mjs", rangeReference, rangeBoxed, rangePacked], { stdio: "inherit" });
for (const [profile, file] of [["boxed", rangeBoxed], ["packed", rangePacked]]) {
  const api = await allocationCounter(file);
  const span = 65536;
  const base = api.__pin(api.__new(span, 1));
  for (const name of ["clippedSampleBlocks", "rejectedSensorSamples", "rejectedDepthBlocks"]) {
    const before = api.allocations.value;
    api[name](base, span / 16);
    const count = api.allocations.value - before;
    if (profile === "packed") assert.equal(count, 0n, name);
    else assert.ok(count > 0n, name);
    console.log(`${profile} ${name} allocated ${count} objects per 64 KiB.`);
  }
}
