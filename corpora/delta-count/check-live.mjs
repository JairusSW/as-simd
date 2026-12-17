import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const profiles = ["ordered", "staged"];
if (process.env.AS_SIMD_DELTA_MIXED === "1") profiles.push("staged8", "mixed", "mixed8", "extract");
if (process.env.AS_SIMD_DELTA_PACKED === "1") profiles.push("staged8", "narrow", "narrow8", "narrow-gp8");
for (const mode of profiles) {
  const wasm = "build/delta-count/live-" + mode + ".wasm";
  execFileSync("node_modules/.bin/asc", ["corpora/delta-count/live.ts", "--config", "none", "-O3", "--enable", "simd",
    "--transform", "./transform", "-o", wasm, "-t", wasm + ".wat"], {
    env: { ...process.env, AS_SIMD_TARGET: process.env.AS_SIMD_DELTA_TARGET ?? "arm64", AS_SIMD_DELTA_COUNT: mode },
  });
  assert.match(readFileSync(wasm + ".wat", "utf8"), /loop .*as-simd-delta-count/);
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(wasm));
  const base = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer, base, 65536);
  const input = Uint8Array.from({ length: bytes.length }, (_, i) => (i ^ (i >>> 3)) * 101);
  const cases = [[1511, 1, 745], [1, 1, 745], [745, 1, 745], [8, 1, 745], [0, 2, 745], [1, 745, 2]];
  for (const [dst, a, b] of cases) {
    for (const n of [0, 1, 4, 5, 8, 9, 33]) {
      bytes.set(input);
      const result = input.slice();
      let count = 0xfffffff8;
      const last = new Uint8Array(16);
      for (let i = 0; i < n; ++i) {
        for (let lane = 0; lane < 16; ++lane) last[lane] = result[a + 1 + i * 16 + lane] ^ result[b + 2 + i * 16 + lane];
        result.set(last, dst + 3 + i * 16);
        count += +last.some(byte => byte);
      }
      const word = new DataView(last.buffer).getUint32(0, true);
      const want = (count + word + (a + base) + 3 * (b + base) + 5 * (dst + base) + 9 * n * 16 + (-1 << 24)) >>> 0;
      assert.equal(api.live(base + dst, base + a, base + b, n) >>> 0, want);
      assert.deepEqual(bytes, result);
    }
  }
}
console.log("The last delta, all three advanced cursors, and the post-decrement counter stayed live.");
