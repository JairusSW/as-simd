import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

mkdirSync("build/compare-scan", { recursive: true });

for (const profile of ["offset", "end-index", "mixed"]) {
  const wasm = "build/compare-scan/live-" + profile + ".wasm";
  execFileSync("node_modules/.bin/asc", ["corpora/compare-scan/live.ts", "--config", "none", "-O3", "--enable", "simd",
    "--transform", "./transform", "-o", wasm, "-t", wasm + ".wat"], {
    env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_COMPARE_SCANS: profile },
  });
  assert.equal([...readFileSync(wasm + ".wat", "utf8").matchAll(/loop .*as-simd-compare/g)].length, 2);
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(wasm));
  const base = api.memory.grow(1) * 65536;
  const memory = new Uint8Array(api.memory.buffer);
  for (const [a, b] of [[base + 1, base + 4099], [base + 4099, base + 1]]) {
    for (const bytes of [0, 64, 79, 80, 81, 128, 192, 412]) {
      const complete = (bytes + 15) & ~15;
      memory.fill(0xa5, a, a + complete);
      memory.fill(0xa5, b, b + complete);
      for (let i = 0; i < complete; i += 16) memory[a + i] = memory[b + i] = i >>> 4;
      for (let i = 0; i <= complete; i += 16) {
        if (i < complete) memory[b + i] ^= 1;
        assert.equal(api.resume(a, b, a + bytes), (BigInt(a + i) << 32n) | BigInt(b + i));
        const last = i < complete ? i : i - 16;
        assert.equal(api.rememberLast(a, b, a + bytes), last < 0 ? 0 : memory[a + last] | memory[b + last] << 8);
        assert.equal(api.widerReduction(a, b, a + bytes), a + complete);
        if (i < complete) memory[b + i] ^= 1;
      }
    }
  }
}
console.log("Grouped scans preserve both addresses and final loaded vectors, including mismatches and cleanup blocks.");
