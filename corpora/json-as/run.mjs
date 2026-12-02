import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
const [baseline, candidate, payload] = process.argv.slice(2);
const input = readFileSync(payload, "utf8");
JSON.parse(input);
const expected = JSON.stringify(input);
const variants = [];
for (const file of [baseline, candidate]) {
  const {
    instance: { exports: e },
  } = await WebAssembly.instantiate(readFileSync(file), {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const encoded = Buffer.from(input, "utf16le");
  const ptr = e.__pin(e.__new(encoded.length, 2));
  new Uint8Array(e.memory.buffer, ptr, encoded.length).set(encoded);
  assert.equal(e.validate(ptr), 1);
  const output = e.quote(ptr);
  const size = new DataView(e.memory.buffer).getUint32(output - 4, true);
  assert.equal(
    Buffer.from(e.memory.buffer, output, size).toString("utf16le"),
    expected,
  );
  variants.push({ validate: () => e.validate(ptr), quote: () => e.quote(ptr) });
}
for (const operation of ["validate", "quote"]) {
  const samples = [];
  for (let r = -2; r < 9; r++) {
    const elapsed = [];
    for (const i of r % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let k = 0; k < 32; k++) variants[i][operation]();
      elapsed[i] = performance.now() - start;
    }
    if (r >= 0) samples.push(elapsed);
  }
  console.log(
    JSON.stringify({
      operation,
      payload,
      arch: process.arch,
      median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[4],
      samples,
    }),
  );
}
