import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../host-snapshot.mjs";
const verify = process.argv.includes("--verify");
const wasm = process.argv
  .slice(2)
  .filter((x) => x !== "--verify")
  .map((p) => readFileSync(p));
const hash = (b) => createHash("sha256").update(b).digest("hex");
const variants = await Promise.all(
  wasm.map(async (bytes) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(bytes, {
      env: {
        abort() {
          throw Error("abort");
        },
      },
    });
    const ptr = api.__pin(api.__new(1048576, 1));
    return { api, ptr };
  }),
);
for (const seed of [
  "🎵🎶🌎🚀",
  "🎵🎶🌎🚀hello",
  "The quick brown fox jumps over the lazy dog. ",
]) {
  const text = seed.repeat(1024),
    input = Buffer.from(text, "utf16le"),
    output = Buffer.from(text);
  const calls = variants.map(({ api, ptr }) => {
    new Uint8Array(api.memory.buffer, ptr, input.length).set(input);
    const call = () => api.encode(ptr, text.length, ptr + 524288);
    assert.equal(call(), output.length);
    assert.deepEqual(
      Buffer.from(api.memory.buffer, ptr + 524288, output.length),
      output,
    );
    return call;
  });
  if (verify) continue;
  const count = Math.ceil(8388608 / input.length),
    samples = [];
  for (let round = -2; round < 9; round++) {
    const times = [];
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let k = 0; k < count; k++) calls[i]();
      times[i] = performance.now() - start;
    }
    if (round >= 0) samples.push(times);
  }
  console.log(
    JSON.stringify({
      ...hostSnapshot(),
      seed,
      arch: process.arch,
      callsPerRound: count,
      moduleSha256: wasm.map(hash),
      inputSha256: hash(input),
      median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[4],
      samples,
    }),
  );
}
