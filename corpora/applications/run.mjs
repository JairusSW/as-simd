import { createHash } from "node:crypto";
import { cpus } from "node:os";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const [baseline, candidate, input] = process.argv.slice(2);
const corpus = readFileSync(input);
const length = 65536;
assert.ok(corpus.length, "the benchmark payload is empty");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const provenance = {
  cpu: cpus()[0].model,
  node: process.version,
  v8: process.versions.v8,
  inputSha256: hash(corpus),
  moduleSha256: [],
};
const variants = [];
for (const path of [baseline, candidate]) {
  const wasm = readFileSync(path);
  provenance.moduleSha256.push(hash(wasm));
  const { instance } = await WebAssembly.instantiate(wasm, {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const exports = instance.exports;
  const base = exports.memory.grow(5) * 65536;
  const bytes = new Uint8Array(exports.memory.buffer, base);
  for (let i = 0; i < length * 2 + 16; i++)
    bytes[i] = corpus[i % corpus.length];
  variants.push({ exports, base, bytes });
}
for (const [name, fn] of Object.entries(variants[0].exports)) {
  if (typeof fn !== "function") continue;
  const calls = variants.map(({ exports, base }) =>
    fn.length === 2
      ? () => exports[name](base, length / 16)
      : () =>
          exports[name](
            base + length * 3,
            base,
            base + length + 16,
            length / 16,
          ),
  );
  const outputs = variants.map(({ bytes }, i) => {
    bytes.fill(0, length * 3);
    return [calls[i](), bytes.slice(length * 3)];
  });
  assert.deepEqual(outputs[0], outputs[1], name);
  const samples = [];
  for (let round = -2; round < 9; round++) {
    const elapsed = [];
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let k = 0; k < 512; k++) calls[i]();
      elapsed[i] = performance.now() - start;
    }
    if (round >= 0) samples.push(elapsed);
  }
  const ratios = samples.map(([a, b]) => a / b).sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      name,
      arch: process.arch,
      ...provenance,
      median: ratios[4],
      samples,
    }),
  );
}
