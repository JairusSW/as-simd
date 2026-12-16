import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const dir = "build/mask-helpers/scratch";
mkdirSync(dir, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const variants = [];
for (const simd of [false, true]) {
  for (const mode of ["0", "1", "unsigned", "general", "count"]) {
    const file = dir + "/" + (simd ? "simd" : "words") + "-" + mode + ".wasm";
    execFileSync("node_modules/.bin/asc", [
      "corpora/mask-helpers/range-scratch.ts", "--config", "none", "-O3", "--exportRuntime",
      simd ? "--enable" : "--disable", "simd", "--transform", "./transform", "-o", file,
    ], { env: { ...env, AS_SIMD_WORD_RANGES: mode === "0" ? "0" : "1",
      AS_SIMD_VECTOR_RANGES: mode === "0" ? "0" : "1",
      AS_SIMD_UNSIGNED_RANGES: ["unsigned", "general", "count"].includes(mode) ? "1" : "0",
      AS_SIMD_GENERAL_WORD_RANGES: mode === "general" || mode === "count" ? "1" : "0",
      AS_SIMD_RANGE_POPCOUNT: mode === "count" ? "1" : "0" } });
    const bytes = readFileSync(file);
    const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
      env: { abort() { throw Error("abort"); } },
    });
    const address = api.__pin(api.__new(64, 1));
    variants.push({ api, bytes, address, simd });
  }
}
for (const mode of [1, 2, 3, 4, 6, 7]) assert.notDeepEqual(variants[mode - 1].bytes, variants[mode].bytes);
for (const mode of [8, 9]) assert.deepEqual(variants[7].bytes, variants[mode].bytes);
const bitmaskExports = ["maskUnsignedBytes", "maskIrregularBytes", "maskIrregularSamples", "maskIrregularWords", "maskRejectedSamples"];
const countExports = ["countIrregularBytes", "countIrregularWords", "countRejectedSamples"];
function bodies(bytes, names) {
  const wasm = b.readBinary(bytes);
  try {
    return names.map(name => {
      const { value } = b.getExportInfo(wasm.getExport(name));
      const seen = new Set();
      function reachable(target) {
        if (seen.has(target)) return "";
        seen.add(target);
        const fn = wasm.getFunction(target);
        const body = fn ? b.getFunctionInfo(fn).body : 0;
        if (!body) return "";
        const text = b.emitText(body);
        return text + [...text.matchAll(/\(call \$([^\s)]+)/g)].map(([, callee]) => reachable(callee)).join("");
      }
      return reachable(value);
    });
  } finally {
    wasm.dispose();
  }
}
const control = bodies(variants[2].bytes, bitmaskExports);
const fused = bodies(variants[3].bytes, bitmaskExports);
for (const [i, name] of bitmaskExports.entries()) assert.notEqual(fused[i], control[i], name);
assert.notDeepEqual(bodies(variants[2].bytes, ["nativeIrregularWords"]),
  bodies(variants[3].bytes, ["nativeIrregularWords"]));
const countControl = bodies(variants[3].bytes, countExports);
const countFused = bodies(variants[4].bytes, countExports);
for (const [i, name] of countExports.entries()) {
  assert.notEqual(countFused[i], countControl[i], name);
  assert.match(countFused[i], /\(i64.popcnt\b/, name);
  assert.doesNotMatch(countFused[i], /\(i32.popcnt\b/, name);
}
for (const [check, native, width, min, max, lastLower, start, end, bitmask, count, outside] of [
  ["checkBytes", "nativeBytes", 1, -100, -69, false, -128, 127],
  ["checkSamples", "nativeSamples", 2, -512, 511, true, -32768, 32767],
  ["checkWords", "nativeWords", 4, 4096, 8191, false, 4088, 8199],
  ["checkUnsignedBytes", "nativeUnsignedBytes", 1, 160, 191, false, 0, 255, "maskUnsignedBytes"],
  ["checkUnsignedSamples", "nativeUnsignedSamples", 2, 32256, 33279, true, 0, 65535],
  ["checkUnsignedWords", "nativeUnsignedWords", 4, 0x7ffff800, 0x800007ff, false, 0x7ffff7f8, 0x80000807],
  ["checkIrregularBytes", "nativeIrregularBytes", 1, -110, 89, false, -128, 127, "maskIrregularBytes", "countIrregularBytes"],
  ["checkUnsignedIrregularSamples", "nativeIrregularSamples", 2, 30001, 35000, true, 0, 65535, "maskIrregularSamples"],
  ["checkUnsignedIrregularWords", "nativeIrregularWords", 4, 0x7ffff011, 0x80007003, false, 0x7ffff00a, 0x80007009, "maskIrregularWords", "countIrregularWords"],
  ["checkClippedSamples", "nativeClippedSamples", 2, -512, 511, false, -32768, 32767, undefined, undefined, true],
  ["checkUnsignedRejectedSamples", "nativeUnsignedRejectedSamples", 2, 30001, 35000, true, 0, 65535, "maskRejectedSamples", "countRejectedSamples", true],
]) {
  const lanes = 16 / width;
  const input = Buffer.alloc(16);
  for (let value = start; value <= end; value++) {
    const varyingLane = (value % lanes + lanes) % lanes;
    const last = Buffer.alloc(8);
    const range = Buffer.alloc(8);
    let expected = true;
    let expectedMask = 0;
    let expectedCount = 0;
    for (let lane = 0; lane < lanes; lane++) {
      const sample = lane === varyingLane ? value : min - Number(!!outside);
      if (check.startsWith("checkUnsigned")) input.writeUIntLE(sample, lane * width, width);
      else input.writeIntLE(sample, lane * width, width);
      const inside = sample >= min && sample <= max;
      const valid = outside ? !inside : inside;
      expected &&= valid;
      if (valid) {
        expectedMask |= 1 << lane;
        expectedCount++;
      }
      if (lane < lanes / 2) continue;
      const byte = (lane - lanes / 2) * width;
      if (valid) range.fill(255, byte, byte + width);
      const lastInside = lastLower ? sample >= min : sample <= max;
      if (lastInside !== !!outside) last.fill(255, byte, byte + width);
    }
    for (const { api, address, simd } of variants) {
      new Uint8Array(api.memory.buffer, address, 16).set(input);
      if (check === "checkSamples") assert.equal(api.directSamples(address), Number(expected), "directSamples");
      function verify(name, result) {
        assert.equal(api[name](address, address + 32), result, name);
        if (simd) return;
        const actual = new Uint8Array(api.memory.buffer, address + 32, 16);
        assert.deepEqual(Buffer.from(actual.subarray(0, 8)), last, name + " lane scratch");
        assert.deepEqual(Buffer.from(actual.subarray(8)), range, name + " combined scratch");
      }
      verify(simd ? native : check, Number(expected));
      if (bitmask) verify(bitmask, expectedMask);
      if (count) verify(count, expectedCount);
    }
  }
}
console.log("Signed and unsigned range fusion preserved exact masks and both fallback scratch words.");
