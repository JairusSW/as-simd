import { createHash } from "node:crypto";
import { lateRuns } from "./late-runs.mjs";
import { hostSnapshot } from "../host-snapshot.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const verify = process.argv.includes("--verify");
const repeats = Number(process.env.UTF_BENCH_REPEATS ?? 1024);
const repeatCalls = Number(process.env.UTF_BENCH_CALLS ?? 128);
assert.ok(Number.isSafeInteger(repeats) && repeats > 0 && repeats <= 1024);
assert.ok(Number.isSafeInteger(repeatCalls) && repeatCalls > 0);
const payloadDir = process.env.UTF_BENCH_PAYLOADS;
const wikipedia = process.env.UTF_BENCH_WIKIPEDIA;
const documents = payloadDir || wikipedia;
const names = wikipedia ? ["chinese", "english", "japanese", "russian"] : ["canada", "citm_catalog", "twitter"];
const inputs = documents
  ? names.map((seed) => {
      const data = readFileSync(join(documents, seed + (wikipedia ? ".html" : ".min.json")));
      return {
        seed,
        text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          data,
        ),
      };
    })
  : process.env.UTF_BENCH_LATE_RUNS === "1"
    ? [...lateRuns].map(([seed, text]) => ({ seed, text }))
    : [
      "The quick brown fox jumps over the lazy dog. ",
      "Здравствуй! 你好世界! 🎵🎶 Hello, mixed text. ",
      ...(process.env.UTF_BENCH_SURROGATES === "1"
        ? ["𐐷🎵🚀𠮷𝄞", "a🎵é中𐐷b🚀ø好𝄞"]
        : []),
      ...(process.env.UTF_BENCH_FIXED_WIDTH === "1"
        ? ["世界漢字中文東京京都。", "ПриветмирЗдравствуй", "Heading. Heading. 世界漢字中文東京京都。"]
        : []),
      ...(process.env.UTF_BENCH_ASCII_RUNS === "1"
        ? ["é" + "ASCII text. ".repeat(4) + "文", "é" + "ASCII text. ".repeat(9) + "文"]
        : []),
    ].map((seed) => ({ seed, text: seed.repeat(repeats) }));
const dst = documents
  ? Math.ceil(
      Math.max(
        ...inputs.map(({ text }) =>
          Math.max(text.length * 2, Buffer.byteLength(text)),
        ),
      ) / 16,
    ) * 16
  : 524288;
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
  const ptr = e.__pin(e.__new(dst * 2, 1));
  modules.push({ e, ptr, moduleHash: hash(bytes) });
}
const host = verify ? {} : hostSnapshot();
const decodeOnly = process.env.UTF_BENCH_DECODE_ONLY === "1";
const encodeOnly = process.env.UTF_BENCH_ENCODE_ONLY === "1";
assert.ok(!(decodeOnly && encodeOnly), "select at most one conversion direction");
const directions = decodeOnly ? [true] : encodeOnly ? [false] : [true, false];
for (const { seed, text } of inputs) {
  for (const decode of directions) {
    const input = Buffer.from(text, decode ? "utf8" : "utf16le");
    const callsPerRound = documents
      ? Math.ceil(16777216 / input.length)
      : repeatCalls;
    const expected = Buffer.from(text, decode ? "utf16le" : "utf8");
    const calls = modules.map(({ e, ptr }) => {
      new Uint8Array(e.memory.buffer, ptr, input.length).set(input);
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
        for (let k = 0; k < callsPerRound; k++) calls[i]();
        times[i] = performance.now() - start;
      }
      if (r >= 0) samples.push(times);
    }
    console.log(
      JSON.stringify({
        ...host,
        inputSha256: hash(input),
        moduleSha256: modules.map((module) => module.moduleHash),
        callsPerRound,
        ...(documents ? { payload: seed } : { repeats }),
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
