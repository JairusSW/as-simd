import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../host-snapshot.mjs";

const [first, second, input] = process.argv.slice(2);
const length = Number(process.argv[5] ?? 1048576);
const placement = process.argv[6] ?? "separate";
assert.ok(Number.isSafeInteger(length) && length > 0 && length % 16 === 0);
assert.ok(placement === "separate" || placement === "alias");
const corpus = readFileSync(input);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const modules = [first, second].map(path => readFileSync(path));
const provenance = { ...hostSnapshot(), arch: process.arch, inputSha256: hash(corpus), moduleSha256: modules.map(hash) };
const capacity = length * 4 + 65536;
const variants = [];
for (const bytes of modules) {
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const { memory } = instance.exports;
  const base = memory.grow(Math.ceil(capacity / 65536)) * 65536;
  const view = () => new Uint8Array(memory.buffer, base, capacity);
  const data = view();
  for (let i = 0; i < capacity; i++) data[i] = corpus[i % corpus.length];
  const dst = base + (placement === "alias" ? 0 : length * 3);
  const a = base, b = base + length + 16;
  variants.push({ exports: instance.exports, view, dst, a, b });
}

for (const name of ["countedLuma", "byteLuma", "byteFloat"]) {
  const bound = name === "countedLuma" ? length / 16 : length;
  const calls = variants.map(({ exports, dst, a, b }) => () => exports[name](dst, a, b, bound));
  calls.forEach(call => call());
  assert.deepEqual(variants[0].view(), variants[1].view(), name);
  const samples = [];
  for (let round = -2; round < 9; round++) {
    const elapsed = [0, 0];
    for (const index of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let i = 0; i < 16; i++) calls[index]();
      elapsed[index] = performance.now() - start;
    }
    if (round >= 0) samples.push(elapsed);
  }
  console.log(JSON.stringify({ name, length, placement, callsPerRound: 16, ...provenance, samples }));
}
