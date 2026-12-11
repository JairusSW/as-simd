import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const dir = "build/mask-helpers/scratch";
mkdirSync(dir, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const variants = [];
for (const simd of [false, true]) {
  for (const mode of ["0", "1"]) {
    const file = dir + "/" + (simd ? "simd" : "words") + "-" + mode + ".wasm";
    execFileSync("node_modules/.bin/asc", [
      "corpora/mask-helpers/range-scratch.ts", "--config", "none", "-O3", "--exportRuntime",
      simd ? "--enable" : "--disable", "simd", "--transform", "./transform", "-o", file,
    ], { env: { ...env, AS_SIMD_WORD_RANGES: mode, AS_SIMD_VECTOR_RANGES: mode } });
    const bytes = readFileSync(file);
    const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
      env: { abort() { throw Error("abort"); } },
    });
    const address = api.__pin(api.__new(64, 1));
    variants.push({ api, bytes, address, simd });
  }
}
assert.notDeepEqual(variants[0].bytes, variants[1].bytes);
assert.notDeepEqual(variants[2].bytes, variants[3].bytes);
for (const [check, native, width, min, max, lastLower, start, end] of [
  ["checkBytes", "nativeBytes", 1, -100, -69, false, -128, 127],
  ["checkSamples", "nativeSamples", 2, -512, 511, true, -32768, 32767],
  ["checkWords", "nativeWords", 4, 4096, 8191, false, 4088, 8199],
]) {
  const lanes = 16 / width;
  const input = Buffer.alloc(16);
  for (let value = start; value <= end; value++) {
    const varyingLane = (value % lanes + lanes) % lanes;
    const last = Buffer.alloc(8);
    const range = Buffer.alloc(8);
    let expected = true;
    for (let lane = 0; lane < lanes; lane++) {
      const sample = lane === varyingLane ? value : min;
      input.writeIntLE(sample, lane * width, width);
      const valid = sample >= min && sample <= max;
      expected &&= valid;
      if (lane < lanes / 2) continue;
      const byte = (lane - lanes / 2) * width;
      if (valid) range.fill(255, byte, byte + width);
      if (lastLower ? sample >= min : sample <= max) last.fill(255, byte, byte + width);
    }
    for (const { api, address, simd } of variants) {
      new Uint8Array(api.memory.buffer, address, 16).set(input);
      if (width === 2) assert.equal(api.directSamples(address), Number(expected), "directSamples");
      if (simd) {
        assert.equal(api[native](address), Number(expected), native);
        continue;
      }
      assert.equal(api[check](address, address + 32), Number(expected), check);
      const actual = new Uint8Array(api.memory.buffer, address + 32, 16);
      assert.deepEqual(Buffer.from(actual.subarray(0, 8)), last, check + " lane scratch");
      assert.deepEqual(Buffer.from(actual.subarray(8)), range, check + " combined scratch");
    }
  }
}
console.log("Signed range fusion preserved exact masks and both fallback scratch words.");
