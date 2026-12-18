import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { samples } from "./input.mjs";

const files = process.argv.slice(2);
const modules = await Promise.all(files.map(file => WebAssembly.compile(readFileSync(file))));
const wav = readFileSync(new URL("./tone.wav", import.meta.url));
const cases = [
  [255, "normal"], [256, "normal"], [257, "normal"], [271, "normal"], [272, "normal"],
  [1023, "normal"], [1024, "normal"], [65535, "normal"],
  [513, "wasted"], [513, "late-odd"], [513, "mutable-table"],
  [513, "overlap-forward"], [513, "overlap-backward"],
  [256, "source-table"], [256, "destination-table"],
  [513, "normal-cold"], [256, "source-table-cold"], [256, "destination-table-cold"],
  [513, "short-output"], [513, "short-input"],
];

for (const [count, test] of cases) {
  const cold = test.endsWith("-cold");
  const shape = cold ? test.slice(0, -"-cold".length) : test;
  const observations = await Promise.all(modules.map(async module => {
    const { exports: api } = await WebAssembly.instantiate(module, {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    const start = api.__pin(api.__new(280000, 1));
    api.memory.grow(1);
    const memory = new Uint8Array(api.memory.buffer);
    const table = api.__crcTestTable();
    const pcm = samples(wav, count, shape === "wasted" ? 4 : 0);
    if (shape === "late-odd") for (let i = 0; i < 8; i += 2) pcm[i] &= 254;
    // Initialize the table before mutating or using it as an input span.
    if (!cold) {
      memory.set(samples(wav, 16, 0), start + 1);
      api.encode(start + 1, 16, start + 512);
    }
    let input = start + 1, output = start + 132000;
    if (shape === "mutable-table") {
      for (let i = 0; i < 512; i++) memory[table + i] ^= i & 255;
    }
    if (shape === "overlap-forward") output = input + 11;
    if (shape === "overlap-backward") { input += 97; output = input - 95; }
    if (shape === "source-table") input = table;
    if (shape === "destination-table") output = table;
    if (shape === "short-output") output = memory.length - 2 * count;
    if (shape === "short-input") input = memory.length - 2 * count + 1;
    if (shape !== "destination-table") memory.fill(0xdb, output, output + 64 + 2 * count);
    if (shape !== "source-table") memory.set(pcm.subarray(0, memory.length - input), input);
    let result;
    try {
      result = api.encode(input, count, output);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    return {
      result,
      output: memory.slice(output, output + (typeof result === "number" ? result : 64 + 2 * count)),
      input: memory.slice(input, input + 2 * count),
      table: memory.slice(table, table + 512),
    };
  }));
  assert.deepEqual(observations[1], observations[0], `${test}, ${count} samples`);
}
console.log("Fused CRC preserves complete FLAC frames, overlap, mutable tables, and output before traps.");
