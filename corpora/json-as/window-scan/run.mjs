import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../../host-snapshot.mjs";

const files = process.argv.slice(2);
assert.equal(files.length, 2);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const host = hostSnapshot();
const modules = await Promise.all(
  files.map(async (file) => {
    const wasm = readFileSync(file);
    const {
      instance: { exports: e },
    } = await WebAssembly.instantiate(wasm, {
      env: {
        abort() {
          throw Error("AssemblyScript abort");
        },
      },
    });
    const base = e.__pin(e.__new(131072, 1));
    return { e, base, hash: digest(wasm) };
  }),
);

for (const length of [16, 48, 96, 160, 1024, 8192, 65536]) {
  // Leave ordinary source bytes after the quote, as in a complete JSON input.
  const source = Buffer.from("a".repeat(65535) + '"', "utf16le");
  source.writeUInt16LE(34, length - 2);
  const callsPerRound = Math.min(262144, Math.ceil(16777216 / length));
  const invoke = modules.map(({ e, base }) => {
    new Uint8Array(e.memory.buffer, base, source.length).set(source);
    const run = () => e.firstStringEvent(base, base + source.length);
    assert.equal(run(), base + length - 2);
    return run;
  });
  const samples = [];
  for (let round = -2; round < 9; round++) {
    const times = [];
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let c = 0; c < callsPerRound; c++) invoke[i]();
      times[i] = performance.now() - start;
    }
    if (round >= 0) samples.push(times);
  }
  const median = samples.map(([a, b]) => a / b).sort((a, b) => a - b)[4];
  console.log(
    JSON.stringify({
      ...host,
      length,
      callsPerRound,
      median,
      samples,
      arch: process.arch,
      moduleSha256: modules.map((m) => m.hash),
      inputSha256: digest(source),
    }),
  );
}
