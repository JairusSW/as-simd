import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "build/corpora/vector-equality";
const modes = ["plain", "pairs4", "pairs8", "narrow4", "shared"];
const modules = [];
mkdirSync(root, { recursive: true });
for (const mode of modes) {
  const output = join(root, "native-live-" + mode);
  const options = mode === "plain" ? [] : ["--transform", "./transform"];
  if (mode === "shared") options.push("--enable", "threads", "--sharedMemory", "--maximumMemory", "8");
  execFileSync("node_modules/.bin/asc", ["corpora/vector-equality/native-live.ts", "--config", "none", "-O3",
    "--enable", "simd", ...options, "-o", output + ".wasm", "-t", output + ".wat"],
  { env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_NATIVE_RECORD_COUNT: mode === "shared" ? "pairs4" : mode } });
  const wat = readFileSync(output + ".wat", "utf8");
  if (mode === "plain" || mode === "shared") {
    assert.doesNotMatch(wat, /loop .*as-simd-native-record-count/);
    if (mode === "shared") continue;
  } else assert.equal(wat.match(/loop .*as-simd-native-record-count/g)?.length, 2, mode);
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(output + ".wasm"));
  const base = api.memory.grow(1) * 65536;
  modules.push({ mode, api, base, bytes: new Uint8Array(api.memory.buffer) });
}

for (const { mode, api, base, bytes } of modules) {
  const a = base + 1, b = base + 1503;
  for (const blocks of [0, 1, 4, 5, 7, 8, 9, 16, 31, 32, 33, 65]) {
    const span = 16 * blocks;
    for (const orientation of [[a, b], [b, a]]) {
      const [left, right] = orientation;
      // Flip every tested bit in a separate record. Some records compare
      // equal, and a false positive in one half must not cancel another.
      for (const bit of [0, 7, 31, 63, 64, 95, 120, 127]) {
        for (let i = 0; i < span; ++i) bytes[left + 1 + i] = bytes[right + 3 + i] = i * 173;
        let changed = 0;
        for (let i = 0; i < blocks; ++i) {
          if (i % 5 < 2) continue;
          bytes[right + 3 + i * 16 + (bit >> 3)] ^= 1 << (bit & 7);
          ++changed;
        }
        const remainder = 0xfffffff8 + (left + span) * 3 + (right + span) * 5 + (-1 << 24);
        assert.equal(api.matched(left, right, blocks) >>> 0, (remainder + blocks - changed) >>> 0, mode);
        assert.equal(api.changed(left, right, blocks) >>> 0, (remainder + changed) >>> 0, mode);
      }
    }
  }
  const limit = bytes.length;
  for (const operation of ["matched", "changed"]) {
    // With an offset of 3, the final operand crosses the page when the
    // un-offset span appears to fit.
    assert.throws(() => api[operation](a, limit - 4 * 16 - 2, 4), WebAssembly.RuntimeError);
    assert.throws(() => api[operation](limit - 8 * 16, b, 8), WebAssembly.RuntimeError);
    assert.throws(() => api[operation](0xfffffff0, b, 1), WebAssembly.RuntimeError);
    assert.doesNotThrow(() => api[operation](a, limit - 8 * 16 - 3, 8));
  }
}
console.log("Packed record counts matched the byte oracle, post-decrement values, and exact load bounds.");
