import { createHash } from "node:crypto";
import { hostSnapshot } from "../host-snapshot.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const verify = process.argv.includes("--verify");
const modules = [];
for (const path of process.argv.slice(2).filter((x) => x !== "--verify")) {
  const bytes = readFileSync(path);
  const {
    instance: { exports: e },
  } = await WebAssembly.instantiate(bytes, {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  const ptr = e.__pin(e.__new(1048576, 1));
  modules.push({ e, ptr, moduleHash: hash(bytes) });
}
const host = verify ? {} : hostSnapshot();
for (const seed of [
  "The quick brown fox jumps over the lazy dog. ",
  "Здравствуй! 你好世界! 🎵🎶 Hello, mixed text. ",
]) {
  const text = seed.repeat(1024);
  for (const decode of [true, false]) {
    const input = Buffer.from(text, decode ? "utf8" : "utf16le");
    const expected = Buffer.from(text, decode ? "utf16le" : "utf8");
    const calls = modules.map(({ e, ptr }) => {
      new Uint8Array(e.memory.buffer, ptr, input.length).set(input);
      const dst = 524288;
      const call = decode
        ? () => e.utf8_to_utf16le(ptr, input.length, ptr + dst)
        : () => e.utf16le_to_utf8(ptr, text.length, ptr + dst);
      assert.equal(call(), decode ? text.length : expected.length);
      assert.deepEqual(
        Buffer.from(e.memory.buffer, ptr + dst, expected.length),
        expected,
      );
      return call;
    });
    if (verify) continue;
    const samples = [];
    for (let r = -2; r < 9; r++) {
      const times = [];
      for (const i of r % 2 ? [1, 0] : [0, 1]) {
        const start = performance.now();
        for (let k = 0; k < 128; k++) calls[i]();
        times[i] = performance.now() - start;
      }
      if (r >= 0) samples.push(times);
    }
    console.log(
      JSON.stringify({
        ...host,
        inputSha256: hash(input),
        moduleSha256: modules.map((module) => module.moduleHash),
        callsPerRound: 128,
        decode,
        seed,
        arch: process.arch,
        median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[4],
        samples,
      }),
    );
  }
}

if (verify)
  console.log(
    "All transcoders matched ASCII and multilingual inputs in both directions.",
  );
