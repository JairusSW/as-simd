import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = process.argv[2] ?? "build/compare-scan-bit-widths";
mkdirSync(out, { recursive: true });

for (const [engine, schedule] of [["v8", "simd"], ["wago", "end-index"]]) {
  const path = `${out}/${engine}`;
  execFileSync("node_modules/.bin/asc", ["corpora/compare-scan/bit-widths.ts", "--config", "none", "--enable", "simd",
    "--transform", "./transform", "-O3", "-o", `${path}.wasm`, "-t", `${path}.wat`], {
    env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: engine, AS_SIMD_COMPARE_SCANS: schedule },
    stdio: "inherit",
  });
  assert.equal((readFileSync(`${path}.wat`, "utf8").match(/loop .*as-simd-compare/g) ?? []).length, 4);
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${path}.wasm`));
  const base = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer);
  const start = base + 11, end = start + 258, mask = end + 7;
  for (const [method, lane] of [["words", 2], ["dwords", 4], ["qwords", 8], ["masked", 4]]) {
    for (const passMask of [false, true]) {
      bytes.fill(passMask ? 255 : 127, mask, mask + 16);
      for (let i = 0; i < end - start; ++i) {
        bytes[start + i] = 128;
        const sign = i < 256 && i % lane === lane - 1;
        const expected = sign && (method !== "masked" || passMask) ? i + 1 - lane : end - start;
        assert.equal(api[method](start, end, mask), expected, `${engine}/${method}/${i}/${passMask}`);
        bytes[start + i] = 0;
      }
    }
  }
}
console.log("Grouped scans preserved 16-, 32-, and 64-bit sign masks and runtime bit selection.");
