import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../../host-snapshot.mjs";

const [fixture, ...files] = process.argv.slice(2);
assert.equal(files.length, 2);
const input = readFileSync(fixture);
const phaseSetting = process.env.AS_SIMD_BUFFER_PHASE;
const bufferPhase = phaseSetting === undefined ? undefined : Number(phaseSetting);
assert.ok(bufferPhase === undefined || Number.isInteger(bufferPhase) && bufferPhase >= 0 &&
  bufferPhase < 64 && String(bufferPhase) === phaseSetting);
const expected = Buffer.byteLength(input.toString("utf16le"), "utf8");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const variants = await Promise.all(files.map(async file => {
  const bytes = readFileSync(file);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("abort"); } },
  });
  const padding = bufferPhase ?? 0;
  const base = api.memory.grow(Math.ceil((input.length + padding) / 65536)) * 65536 + padding;
  new Uint8Array(api.memory.buffer, base, input.length).set(input);
  const call = () => api.utf8_length_from_utf16(base, input.length / 2);
  assert.equal(call(), expected);
  return { call, hash: hash(bytes) };
}));
const host = hostSnapshot();
const sampleBytes = Number(process.env.UTF_LENGTH_SAMPLE_BYTES ?? "16777216");
assert.ok(Number.isSafeInteger(sampleBytes) && sampleBytes >= input.length);
const calls = Math.floor(sampleBytes / input.length);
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
  ...host, arch: process.arch, size: input.length, calls, inputSha256: hash(input), bufferPhase,
  moduleSha256: variants.map(v => v.hash), samples,
}));
