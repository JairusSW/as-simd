import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "build/word-unary-stream-tests";
mkdirSync(out, { recursive: true });
const operations = {
  abs32: "i32x4.abs(v128.load(src))",
  largeBias: "i8x16.add_sat_u(i8x16.splat(-1), v128.load(src))",
  lowerBrightness: "i16x8.sub_sat_u(v128.load(src), i16x8.splat(-32768))",
  unsignedBelow: "i16x8.lt_u(v128.load(src), i16x8.splat(-1))",
  unsignedAtMost: "i16x8.le_u(v128.load(src), i16x8.splat(257))",
  signedAbove: "i32x4.gt_s(v128.load(src), i32x4.splat(-10000000))",
  signedAtLeast: "i8x16.ge_s(v128.load(src), i8x16.splat(-1))",
  boundFirst: "i8x16.lt_u(i8x16.splat(99), v128.load(src))",
};
const source = `${out}/input.ts`;
writeFileSync(source, Object.entries(operations).map(([name, value]) => `
  export function ${name}(dst: usize, src: usize, unused: usize, blocks: u32): void {
    while (blocks--) {
      v128.store(dst, ${value});
      dst += 16;
      src += 16;
    }
  }
`).join("\n"));
const flags = [source, "--config", "none", "--exportRuntime", "-O3"];
const baseline = `${out}/plain.wasm`;
const candidate = `${out}/words.wasm`;
const wat = `${out}/words.wat`;
execFileSync("node_modules/.bin/asc", [...flags, "--enable", "simd", "-o", baseline]);
execFileSync("node_modules/.bin/asc", [...flags, "--disable", "simd", "--transform", "./transform",
  "-o", candidate, "-t", wat], {
  env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_WORD_UNARY_STREAM: "4" },
});
const loops = readFileSync(wat, "utf8").match(/^ *(?:block .*UnaryStream\d+\||\(func .*UnaryStream\d+ \(param)/gm);
assert.equal(loops?.length, Object.keys(operations).length);
for (const test of ["corpora/check.mjs", "corpora/stream-order/traps.mjs"]) {
  execFileSync(process.execPath, [test, baseline, candidate], { stdio: "inherit" });
}
