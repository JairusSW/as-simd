import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
const verify = process.argv.includes("--verify");
const variants = [];
for (const file of process.argv.slice(2).filter((x) => x !== "--verify")) {
  const wasm = readFileSync(file);
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(2) * 65536 + 1;
  variants.push({
    api,
    base,
    bytes: new Uint8Array(api.memory.buffer),
    hash: createHash("sha256").update(wasm).digest("hex"),
  });
}
assert.ok(variants.length >= 2);
const modules = variants.map((v) => v.hash);
for (const name of ["findQuote", "findNonAscii", "findUtf16Zero"]) {
  const unit = name === "findUtf16Zero" ? 2 : 1;
  function setup(v, p, end, hit) {
    v.bytes.fill(65, p, Math.min(v.bytes.length, end + 16));
    if (hit >= 0)
      v.bytes.fill(
        name === "findQuote" ? 34 : name === "findNonAscii" ? 128 : 0,
        p + hit,
        p + hit + unit,
      );
    return () => v.api[name](p, end);
  }
  if (verify) {
    for (const v of variants) {
      for (const len of [0, 16, 32, 48, 64, 80, 96, 112, 128, 144, 192]) {
        for (let i = -unit; i < len; i += unit)
          assert.equal(
            setup(v, v.base, v.base + len, i)(),
            v.base + (i < 0 ? len : i),
          );
      }
      // The original may stop before reaching an out-of-bounds later block.
      const limit = v.bytes.length;
      assert.equal(setup(v, limit - 16, limit + 64, 0)(), limit - 16);
      assert.throws(
        setup(v, limit - 16, limit + 64, -1),
        WebAssembly.RuntimeError,
      );
      assert.throws(setup(v, limit - 8, limit, 0), WebAssembly.RuntimeError);
      assert.equal(setup(v, limit, limit - 16, -1)(), limit - 16);
    }
    continue;
  }
  assert.equal(variants.length, 2);
  for (const length of [64, 65536]) {
    for (const hit of [0, Math.floor(length / 2), -1]) {
      const calls = variants.map((v) => setup(v, v.base, v.base + length, hit));
      calls.forEach((f, i) =>
        assert.equal(f(), variants[i].base + (hit < 0 ? length : hit)),
      );
      const rounds = Math.min(
        100000,
        Math.ceil(16777216 / (hit < 0 ? length : hit + 16)),
      );
      const samples = [];
      for (let r = -3; r < 12; r++) {
        const times = [];
        for (const i of r % 2 ? [1, 0] : [0, 1]) {
          const start = performance.now();
          let checksum = 0;
          for (let j = 0; j < rounds; j++) checksum ^= calls[i]();
          times[i] = performance.now() - start;
          assert.equal(checksum, rounds % 2 ? calls[i]() : 0);
        }
        if (r >= 0) samples.push(times);
      }
      const ratios = samples.map(([a, b]) => a / b).sort((a, b) => a - b);
      console.log(
        JSON.stringify({
          name,
          length,
          hit,
          rounds,
          cpu: cpus()[0].model,
          arch: process.arch,
          node: process.version,
          runtimeFlags: process.execArgv,
          moduleSha256: modules,
          median: (ratios[5] + ratios[6]) / 2,
          samples,
        }),
      );
    }
  }
}
if (verify)
  console.log(
    "Every match position, cleanup group, unaligned input and boundary trap matched.",
  );
