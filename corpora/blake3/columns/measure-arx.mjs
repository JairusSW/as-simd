import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostSnapshot } from "../../host-snapshot.mjs";

const [dir, order] = process.argv.slice(2);
assert.ok(order === "forward" || order === "reverse");
const blocks = 4096;
const inputBytes = 64 * blocks;
const calls = 64;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const names = order === "forward" ? ["plain", "default"] : ["default", "plain"];
const variants = await Promise.all(names.map(async name => {
  const wasm = readFileSync(`${dir}/${name}.wasm`);
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm);
  const seed = api.memory.grow(7) * 65536;
  const messages = seed + 64;
  const output = messages + inputBytes;
  const data = new Uint8Array(api.memory.buffer);
  for (let i = 0; i < 64 + inputBytes; i++) data[seed + i] = (i ^ (i >>> 8)) % 251;
  const run = () => api.mixRecords(seed, messages, output, blocks);
  const digest = () => hash(data.subarray(output, output + 32 * blocks));
  return { name, sha256: hash(wasm), run, digest, samples: [] };
}));
for (const v of variants) v.run();
const expected = variants[0].digest();
assert.equal(variants[1].digest(), expected);
for (let round = -3; round < 9; round++) {
  const arranged = round & 1 ? variants.toReversed() : variants;
  for (const v of arranged) {
    const start = performance.now();
    for (let call = 0; call < calls; call++) v.run();
    if (round >= 0) v.samples.push(performance.now() - start);
  }
}
const host = hostSnapshot();
for (const { name, sha256, digest, samples } of variants) {
  assert.equal(digest(), expected);
  console.log(JSON.stringify({
    ...host, arch: process.arch, name, sha256, order, blocks, calls, inputBytes,
    digest: expected, samples, medianMS: samples.toSorted((a, b) => a - b)[4],
  }));
}
