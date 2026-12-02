import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hostSnapshot } from "../host-snapshot.mjs";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const hash = (x) => createHash("sha256").update(x).digest("hex");
const host = hostSnapshot();
const variants = [];
const token = process.argv.includes("--token");
for (const file of process.argv.slice(2).filter((x) => x !== "--token")) {
  const wasm = readFileSync(file);
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(wasm, {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  variants.push({ api, hash: hash(wasm) });
}
assert.equal(variants.length, 2);
for (const [kind, value] of [
  ["short", 'quoted "word"'],
  ["plain", "the quick fox ".repeat(2400)],
  ["earlyEscape", "\n" + "hello λ ".repeat(4000)],
  ["lateEscape", "hello λ ".repeat(4000) + "\n"],
  ["frequentEscapes", "hello\n".repeat(5300)],
]) {
  const encoded = JSON.stringify(value);
  const input = Buffer.from(token ? encoded + ",null" : encoded, "utf16le");
  const operations = variants.map(({ api }) => {
    const p = api.__pin(api.__new(input.length, 2));
    new Uint8Array(api.memory.buffer, p, input.length).set(input);
    const run = token
      ? () => api.tokenEnd(p, p + input.length)
      : () => api.decode(p, p + input.length);
    const result = run();
    if (token) assert.equal(result, p + encoded.length * 2);
    else {
      const size = new DataView(api.memory.buffer).getUint32(result - 4, true);
      assert.equal(
        Buffer.from(api.memory.buffer, result, size).toString("utf16le"),
        value,
      );
    }
    return { run, release: () => api.__unpin(p) };
  });
  const samples = [],
    calls = Math.min(4096, Math.ceil(2097152 / input.length));
  for (let r = -3; r < 15; r++) {
    const times = [];
    for (const i of r % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let j = 0; j < calls; j++) operations[i].run();
      times[i] = performance.now() - start;
    }
    if (r >= 0) samples.push(times);
  }
  console.log(
    JSON.stringify({
      kind,
      bytes: input.length,
      calls,
      inputSha256: hash(input),
      moduleSha256: variants.map((v) => v.hash),
      ...host,
      median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[7],
      samples,
    }),
  );
  operations.forEach((op) => op.release());
}
