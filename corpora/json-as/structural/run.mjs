import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../../host-snapshot.mjs";

const [fixture, ...files] = process.argv.slice(2);
assert.equal(files.length, 2);
const input = readFileSync(fixture);
const children = fixture.endsWith("_children.bin");
const expected = children ? input.readUInt32LE(4) : input.length;
const managedInput = ["polyfill", "words", "words-vs-polyfill"].includes(process.env.JSON_STRUCTURAL_SWEEP);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const variants = await Promise.all(files.map(async file => {
  const bytes = readFileSync(file);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("abort"); } },
  });
  const base = managedInput ? api.__pin(api.__new(input.length, 1)) :
    api.memory.grow(Math.ceil(input.length / 65536)) * 65536;
  new Uint8Array(api.memory.buffer, base, input.length).set(input);
  const call = children ? () => api.scanChildren(base, input.length) : () => api.scan(base, input.length);
  if (children) assert.equal(api.checkChildren(base, input.length), base + expected);
  assert.equal(call(), base + expected);
  return { call, hash: hash(bytes) };
}));
if (process.env.AS_SIMD_STRUCTURAL_CHECK === "1") process.exit(0);
const host = hostSnapshot();
const calls = Math.max(1, Math.floor(16777216 / expected));
const samples = [];
for (let round = -2; round < 9; round++) {
  const elapsed = [];
  for (const i of round & 1 ? [1, 0] : [0, 1]) {
    const start = performance.now();
    for (let n = 0; n < calls; n++) variants[i].call();
    elapsed[i] = performance.now() - start;
  }
  if (round >= 0) samples.push(elapsed);
}
console.log(JSON.stringify({
  ...host, arch: process.arch, size: input.length, calls, inputSha256: hash(input), managedInput,
  moduleSha256: variants.map(v => v.hash), samples,
}));
