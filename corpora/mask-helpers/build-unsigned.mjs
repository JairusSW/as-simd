import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [arch, engine, suite = "unsigned"] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
assert.ok(["v8", "jsc", "wago"].includes(engine));
assert.ok(["unsigned", "general", "general-mask", "general-count"].includes(suite));
const general = suite !== "unsigned";
const count = suite === "general-count";
const masks = suite === "general-mask" || count;
const root = count ? "build/general-range-counts" :
  masks ? "build/general-range-masks" : general ? "build/general-ranges" : "build/unsigned-ranges";
const source = masks ? "irregular-range-masks.ts" : general ? "irregular-ranges.ts" : "unsigned-ranges.ts";
const out = `${root}/${arch}/${engine}`;
mkdirSync(out, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const modules = [];
const profiles = general ? ["plain", "word-control", "word-range", "word-default"] :
  ["plain", "hand", "simd-control", "simd-range", "simd-default", "word-control", "word-range", "word-default"];
for (const profile of profiles) {
  const file = out + "/" + profile + ".wasm";
  const simd = !profile.startsWith("word-");
  const transform = profile !== "plain" && profile !== "hand";
  const settings = profile.endsWith("-default") ? (suite === "general-mask" ? { AS_SIMD_RANGE_POPCOUNT: "0" } : {}) : {
    AS_SIMD_VECTOR_RANGES: "1", AS_SIMD_WORD_RANGES: "1",
    AS_SIMD_UNSIGNED_RANGES: general || profile.endsWith("-range") ? "1" : "0",
    AS_SIMD_GENERAL_WORD_RANGES: general && (count || profile === "word-range") ? "1" : "0",
    AS_SIMD_RANGE_POPCOUNT: count && profile === "word-range" ? "1" : "0",
  };
  execFileSync("node_modules/.bin/asc", [
    "corpora/mask-helpers/" + source, "--config", "none", "-O3", "--exportRuntime",
    "--use", `HAND_RANGE=${Number(profile === "hand")}`, simd ? "--enable" : "--disable", "simd",
    ...(transform ? ["--transform", "./transform"] : []), "-o", file,
  ], { env: { ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, ...settings } });
  modules.push(file);
}
execFileSync(process.execPath, ["corpora/check.mjs", ...modules], { stdio: "inherit" });
const functions = ["lumaWindowBlocks", "sampleWindowBlocks", "wordWindowBlocks"];
function bodies(profile) {
  const wasm = b.readBinary(readFileSync(`${out}/${profile}.wasm`));
  try {
    return functions.map(name => {
      const target = b.getExportInfo(wasm.getExport(name)).value;
      return b.emitText(b.getFunctionInfo(wasm.getFunction(target)).body);
    });
  } finally {
    wasm.dispose();
  }
}
if (general) {
  const control = bodies("word-control");
  const fused = bodies("word-range");
  for (const [i, name] of functions.entries()) assert.notEqual(fused[i], control[i], name);
  if (!count) assert.deepEqual(bodies("word-default"), masks ? control : fused);
  else if (arch === "arm64") assert.deepEqual(bodies("word-default"), fused);
} else {
  assert.deepEqual(readFileSync(`${out}/word-default.wasm`), readFileSync(`${out}/word-range.wasm`));
  const control = bodies("simd-control");
  const fused = bodies("simd-range");
  const selected = bodies("simd-default");
  const wide = arch === "x64" || engine === "wago";
  assert.deepEqual(selected, [control[0], ...(wide ? fused : control).slice(1)]);
}

// Each lane width gets both fully accepted blocks and blocks with one miss.
const input = Buffer.alloc(65536);
const windows = general ? [[1, 16, 194], [2, 30001, 5000], [4, 0x7ffff011, 32755]] :
  [[1, 96, 128], [2, 32256, 1024], [4, 0x7ffff800, 4096]];
for (let block = 0; block < input.length / 16; block++) {
  const [width, start, length] = windows[block % windows.length];
  for (let lane = 0; lane < 16 / width; lane++) {
    const within = start + (block * 73 + lane * 31) % length;
    const value = (block & 1) && lane === block % (16 / width) ? start + length : within;
    input.writeUIntLE(value, block * 16 + lane * width, width);
  }
}
writeFileSync(root + "/windows.bin", input);
