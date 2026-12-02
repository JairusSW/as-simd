import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostSnapshot } from "../host-snapshot.mjs";
import { performance } from "node:perf_hooks";

const [baseline, candidate, mode] = process.argv.slice(2);
const host = hostSnapshot();
const variants = [],
  moduleSha256 = [];
const limit = 4 * 65536;
const initial = Uint8Array.from(
  { length: limit },
  (_, i) => (i * 39 + (i >>> 5)) & 255,
);
for (const file of [baseline, candidate]) {
  const wasm = readFileSync(file);
  moduleSha256.push(createHash("sha256").update(wasm).digest("hex"));
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(wasm);
  api.memory.grow(4 - api.memory.buffer.byteLength / 65536);
  variants.push(api);
}
function args(name, dst, src, count) {
  if (name === "copy") return [dst, src, count];
  if (name === "fill") return [dst, 129, count];
  return [dst, count];
}
if (mode === "--verify") {
  for (const count of [
    0, 1, 15, 16, 17, 63, 64, 65, 127, 2048, 0x10000000, 0xffffffff,
  ]) {
    for (const [dst, src] of [
      [11, 53],
      [64, 64],
      [53, 11],
      [48, 49],
      [49, 48],
      [limit - 33, 11],
      [13, limit - 33],
      [0xffffffff, 23],
    ]) {
      for (const name of ["copy", "clear", "fill"]) {
        const results = variants.map((api) => {
          const memory = new Uint8Array(api.memory.buffer);
          memory.set(initial);
          let result;
          try {
            result = api[name](...args(name, dst, src, count));
          } catch (err) {
            if (!(err instanceof WebAssembly.RuntimeError)) throw err;
            result = "trap";
          }
          return [result, Buffer.from(memory)];
        });
        assert.deepEqual(
          results[0],
          results[1],
          name + " " + [dst, src, count],
        );
      }
    }
  }
  console.log(
    "Bulk-memory lowering preserved return pointers, overlap, partial writes and traps.",
  );
} else {
  for (const length of [64, 256, 4096, 65536])
    for (const name of ["copy", "clear", "fill"]) {
      const calls = Math.min(32768, Math.ceil((32 * 1024 * 1024) / length));
      const inputs = args(name, 131075, 5, length / 16);
      for (const api of variants) {
        new Uint8Array(api.memory.buffer).set(initial);
        assert.equal(api[name](...inputs), inputs[0] + length);
      }
      assert.deepEqual(
        new Uint8Array(variants[0].memory.buffer),
        new Uint8Array(variants[1].memory.buffer),
      );
      const samples = [];
      for (let round = -3; round < 11; round++) {
        const times = [];
        for (const idx of round % 2 ? [1, 0] : [0, 1]) {
          const run = variants[idx][name];
          const start = performance.now();
          for (let j = 0; j < calls; j++) run(...inputs);
          times[idx] = performance.now() - start;
        }
        if (round >= 0) samples.push(times);
      }
      console.log(
        JSON.stringify({
          name,
          length,
          calls,
          ...host,
          moduleSha256,
          samples,
          median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[5],
        }),
      );
    }
}
