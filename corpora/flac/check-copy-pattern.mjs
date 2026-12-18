import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { matchFlacCopy } from "../../transform/lib/flac-copy-pattern.js";

const original = readFileSync("corpora/flac/encode.ts", "utf8");
function matches(source, { handAlias = true, global = "" } = {}) {
  const parser = new Parser();
  parser.parseFile(source, "record-writer.ts", true);
  if (global) parser.parseFile(global, "elsewhere.ts", false);
  return [...matchFlacCopy(parser, handAlias)].map(({ match }) => match.outlined);
}

assert.deepEqual(matches(original), [true]);
assert.deepEqual(matches(original.replace("u64(8000)", "u64(8001)")), [false]);
assert.deepEqual(matches(original.replace("frame + 8, n", "frame + 9, n")), [false]);
assert.deepEqual(matches(original, { handAlias: false }), []);
assert.deepEqual(matches(original.replace("0x8005", "0x1021")), []);
assert.deepEqual(matches(original.replace("0x8000", "0x4000")), []);
assert.deepEqual(matches(original.replace("let initialized = false", "let initialized = true")), []);
assert.deepEqual(matches(original.replace("memory.data(512)", "memory.data(510)")), []);
assert.deepEqual(matches(original.replace("1,0,3,2", "1,0,2,3")), []);
assert.deepEqual(matches(original.replace("const end = subframe", "(dst) += 4; const end = subframe")), []);
assert.deepEqual(matches(original, { global: "@global function popcnt<T>(value: T): T { return value; }" }), []);

const plain = original.replace("let lanes = i16x8.splat(0), blocks = n >> 3;", "let blocks = n >> 3;")
  .replace("if (HAND) lanes = v128.or(lanes, v);\n    else bits |= union(v);", "bits |= union(v);")
  .replace("  if (HAND) bits = union(lanes);\n", "");
const aliases = {
  union: "joinLanes", wastedBits: "lowZeroCount", frameChecksum: "frameCheck", subframe: "writeSamples",
  crcTable: "lookup", initialized: "ready", p: "sourcePtr", n: "sampleCount", dst: "outputPtr",
  frame: "frameStart", out: "target", end: "boundary", i: "step", j: "bit", crc: "residue",
};
const renamed = plain.replace(/0x[\da-f]+|\d+|[A-Za-z_$][\w$]*/gi, name => aliases[name] ?? name);
assert.deepEqual(matches(renamed, { handAlias: false }), [true]);
const differentInitialization = "const crcTable = memory.data(512);\n" +
  renamed.replace("store<u16>(lookup + 2 * step", "store<u16>(crcTable + 2 * step");
assert.deepEqual(matches(differentInitialization, { handAlias: false }), []);
assert.deepEqual(matches(renamed.replace("frameCheck(frameStart, boundary)", "frameCheck(frame, boundary)"),
  { handAlias: false }), []);

const out = "build/crc-structure-independent";
mkdirSync(out, { recursive: true });
const fixture = `${out}/record-writer.ts`;
writeFileSync(fixture, renamed + "\nexport function __crcTestTable(): usize { return lookup; }\n");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
function compile(profile, extra) {
  const wasm = `${out}/${profile}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    fixture, "--config", "none", "--enable", "simd", "--exportRuntime", "-O3", "--transform", "./transform", "-o", wasm,
  ], { env: { ...env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", ...extra } });
  return readFileSync(wasm);
}
const control = compile("control", { AS_SIMD_FLAC_COPY_CRC: "0" });
assert.notDeepEqual(compile("default", {}), control);
execFileSync(process.execPath, [
  "corpora/flac/check-copy-crc.mjs", `${out}/control.wasm`, `${out}/default.wasm`,
], { stdio: "inherit" });
