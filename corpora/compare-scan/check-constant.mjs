import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dir = process.argv[2] ?? "build/compare-scan-constant";
const bitTest = process.argv[3] === "bit-test";
const profiles = process.env.AS_SIMD_COMPARE_PROFILES?.split(" ") ?? ["plain", "control", "hand", "auto", "auto-wago", "mixed", "shared"];
const variants = [];
for (const profile of profiles) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${dir}/${profile}.wasm`), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  variants.push({ profile, api, base, memory: new Uint8Array(api.memory.buffer) });
  if (bitTest) {
    assert.equal(api.commonPrefix(0, 0, base, -1), 0);
    assert.equal(api.commonPrefix(0, 0, base, -2147483648), 0);
  }
}

for (const [kernel, lane] of [["commonPrefix", 1], ["commonUtf16", 2], ["unchangedRecords", 16]]) {
  function run(variant, bytes, hit = -1, available = 4096, alias = false, mask = 128) {
    const { api, base, memory } = variant;
    const end = memory.length;
    const pattern = kernel === "unchangedRecords" && !bitTest ?
      Array.from({ length: 16 }, (_, i) => i * 31 & 255) : [32, 0];
    const b = available === 4096 ? base + 19 : end - available;
    const a = alias ? b : base + 8197;
    for (let i = 0; i < Math.min(available, 1024); ++i) memory[b + i] = pattern[i % pattern.length];
    if (!alias) for (let i = 0; i < 16; ++i) memory[a + i] = pattern[i % pattern.length];
    if (hit >= 0) memory[b + hit] ^= mask;
    try {
      return api[kernel](0, a, b, bytes);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      return "trap";
    }
  }
  if (bitTest) for (let hit = 0; hit < 512; ++hit) {
    const expected = kernel === "commonUtf16" && hit % 2 !== 0 ? hit - 1 : 512;
    for (const variant of variants)
      assert.equal(run(variant, 512, hit, 4096, false, 1), expected, `${variant.profile}/${kernel}/low-bit/${hit}`);
  }
  for (const bytes of [0, 1, 15, 16, 63, 64, 65, 79, 80, 81, 127, 128, 129, 256, 513]) {
    for (let hit = -1; hit < bytes; ++hit) {
      const expected = hit < 0 || hit >= bytes - (kernel === "commonUtf16" ? bytes % 2 : 0)
        ? kernel === "commonUtf16" ? bytes & ~1 : bytes
        : hit - hit % lane;
      for (const variant of variants)
        assert.equal(run(variant, bytes, hit), expected, `${variant.profile}/${kernel}/${bytes}/${hit}`);
    }
  }
  if (kernel === "unchangedRecords") for (const variant of variants)
    assert.equal(run(variant, 513, -1, 4096, true), 513);
  for (const available of [8, 16, 32, 48, 64, 65, 80, 112]) {
    for (const hit of [-1, 0, available - 1]) {
      const expected = run(variants[0], 256, hit, available);
      for (const variant of variants)
        assert.equal(run(variant, 256, hit, available), expected, `${variant.profile}/${kernel}/edge/${available}/${hit}`);
    }
  }
}
console.log(`${bitTest ? "Bit-test" : "Invariant-pattern"} scans preserved byte and lane offsets, partial groups, aliasing, and traps.`);
