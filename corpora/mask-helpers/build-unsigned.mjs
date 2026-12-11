import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const [arch, engine] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
assert.ok(["v8", "jsc", "wago"].includes(engine));
const out = `build/unsigned-ranges/${arch}/${engine}`;
mkdirSync(out, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const modules = [];
for (const profile of ["plain", "hand", "simd-control", "simd-range", "word-control", "word-range"]) {
  const file = out + "/" + profile + ".wasm";
  const simd = !profile.startsWith("word-");
  const transform = profile !== "plain" && profile !== "hand";
  execFileSync("node_modules/.bin/asc", [
    "corpora/mask-helpers/unsigned-ranges.ts", "--config", "none", "-O3", "--exportRuntime",
    "--use", `HAND_RANGE=${Number(profile === "hand")}`, simd ? "--enable" : "--disable", "simd",
    ...(transform ? ["--transform", "./transform"] : []), "-o", file,
  ], { env: { ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
    AS_SIMD_VECTOR_RANGES: "1", AS_SIMD_WORD_RANGES: "1",
    AS_SIMD_UNSIGNED_RANGES: profile.endsWith("-range") ? "1" : "0",
  } });
  modules.push(file);
}
execFileSync(process.execPath, ["corpora/check.mjs", ...modules], { stdio: "inherit" });

// Each lane width gets both fully accepted blocks and blocks with one miss.
const input = Buffer.alloc(65536);
const windows = [[1, 96, 128], [2, 32256, 1024], [4, 0x7ffff800, 4096]];
for (let block = 0; block < input.length / 16; block++) {
  const [width, start, length] = windows[block % windows.length];
  for (let lane = 0; lane < 16 / width; lane++) {
    const within = start + (block * 73 + lane * 31) % length;
    const value = (block & 1) && lane === block % (16 / width) ? start + length : within;
    input.writeUIntLE(value, block * 16 + lane * width, width);
  }
}
writeFileSync("build/unsigned-ranges/windows.bin", input);
