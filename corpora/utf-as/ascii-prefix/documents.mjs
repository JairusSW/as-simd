import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../../host-snapshot.mjs";

const [base, candidate, ...documents] = process.argv.slice(2);
assert.ok(documents.length);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const modules = [base, candidate].map((p) => readFileSync(p));
const host = hostSnapshot();
for (const file of documents) {
  const text = readFileSync(file, "utf8"),
    input = Buffer.from(text, "utf16le");
  const output = Buffer.from(text);
  const calls = [];
  for (const binary of modules) {
    const {
      instance: { exports: e },
    } = await WebAssembly.instantiate(binary, {
      env: {
        abort() {
          throw Error("abort");
        },
      },
    });
    const ptr = e.__pin(e.__new(input.length + output.length + 32, 1));
    const dst = ptr + input.length + 16;
    new Uint8Array(e.memory.buffer, ptr, input.length).set(input);
    const call = () => e.utf16le_to_utf8(ptr, text.length, dst);
    assert.equal(call(), output.length);
    assert.deepEqual(Buffer.from(e.memory.buffer, dst, output.length), output);
    calls.push(call);
  }
  const samples = [],
    callsPerRound = Math.max(1, Math.ceil(33554432 / input.length));
  for (let round = -2; round < 9; round++) {
    const times = [];
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let k = 0; k < callsPerRound; k++) calls[i]();
      times[i] = performance.now() - start;
    }
    if (round >= 0) samples.push(times);
  }
  console.log(
    JSON.stringify({
      ...host,
      name: basename(file),
      inputBytes: input.length,
      inputSha256: hash(input),
      moduleSha256: modules.map(hash),
      callsPerRound,
      samples,
      median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[4],
    }),
  );
}
