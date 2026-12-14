import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/horizontal-extrema-tests";
mkdirSync(dir, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const target = { ...env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8" };
const fixture = "corpora/horizontal-extrema/index.ts";
const negative = `${dir}/observed.ts`;
writeFileSync(negative, `
export function observedMinimum(dst: usize, src: usize, blocks: u32): void {
  let result: u32 = u32.MAX_VALUE;
  while (blocks--) {
    const x = v128.load(src);
    const a = min<u32>(i32x4.extract_lane(x, 0), i32x4.extract_lane(x, 1));
    const b = min<u32>(i32x4.extract_lane(x, 2), i32x4.extract_lane(x, 3));
    result = min<u32>(result, min<u32>(a, b));
    store<u32>(dst, result);
    dst += 4;
    src += 16;
  }
}
`);
function build(source, name, extra = {}) {
  const wasm = `${dir}/${name}.wasm`;
  const wat = `${dir}/${name}.wat`;
  execFileSync("node_modules/.bin/asc", [source, "--config", "none", "--enable", "simd", "-O3",
    "--use", "HAND=0", "--exportRuntime", "--transform", "./transform", "-o", wasm, "-t", wat],
  { env: { ...target, ...extra } });
  return { wasm, wat };
}

const prior = build(fixture, "prior", { AS_SIMD_HORIZONTAL_EXTREMA: "0" });
const tuned = build(fixture, "tuned");
const text = readFileSync(tuned.wat, "utf8");
assert.match(text, /i32x4\.min_u/);
assert.match(text, /i16x8\.max_s/);
assert.match(text, /i8x16\.max_u/);
execFileSync(process.execPath, ["corpora/horizontal-extrema/check.mjs", prior.wasm, tuned.wasm], { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", prior.wasm, tuned.wasm], { stdio: "inherit" });
const observed = build(negative, "observed");
const observedPrior = build(negative, "observed-prior", { AS_SIMD_HORIZONTAL_EXTREMA: "0" });
assert.deepEqual(readFileSync(observed.wasm), readFileSync(observedPrior.wasm));
