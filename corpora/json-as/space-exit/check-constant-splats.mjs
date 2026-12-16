import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { allocationCounter } from "../../allocation-counter.mjs";

const [out] = process.argv.slice(2);
const whitespace = code => code === 32 || (code >= 9 && code <= 13);
const profiles = ["plain", "swar-control", "union-control", "swar"];
const variants = [];
for (const profile of profiles) {
  const file = `${out}/${profile}.wasm`;
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const api = instance.exports;
  const base = api.__pin(api.__new(4096, 1));
  const lanes = new Uint16Array(api.memory.buffer, base, 8);
  lanes.fill(32);
  assert.equal(api.__checkShadow(base), 255, profile);
  lanes.fill(33);
  assert.equal(api.__checkEffect(base), 511, profile);
  assert.equal(api.__checkEffect(base), 511, profile);
  variants.push([profile, api, base]);
}
for (const phase of [0, 2, 6, 14]) {
  for (const len of [1, 2, 7, 8, 9, 15, 16, 17, 31, 32, 33, 65, 127, 128]) {
    for (const token of [0, 8, 14, 31, 33, 44, 0x1020, 0xffff]) {
      for (const withToken of [true, false]) {
        const input = Array.from({ length: len }, (_, i) => [32, 9, 10, 11, 12, 13][i % 6]);
        if (withToken) input.push(token, 32);
        let stop = 0;
        while (stop < input.length && whitespace(input[stop])) ++stop;
        for (const [profile, api, base] of variants) {
          const src = base + phase;
          new Uint16Array(api.memory.buffer, src, input.length).set(input);
          assert.equal(api.__skipPrettyWhitespace(src, src + input.length * 2) - src, stop * 2, profile);
        }
      }
    }
  }
}

const input = new Uint16Array(65536 / 2);
const runs = [7, 8, 15, 31, 64, 121, 257];
let delimiters = 0;
for (let i = 0; i < input.length;) {
  const length = Math.min(input.length - i, runs[delimiters % runs.length]);
  input.fill(32, i, i + length);
  i += length;
  if (i < input.length) {
    input[i++] = delimiters % 2 ? 44 : 0x1020;
    ++delimiters;
  }
}
writeFileSync(`${out}/input.bin`, new Uint8Array(input.buffer));
for (const profile of profiles) {
  const api = await allocationCounter(`${out}/${profile}.wasm`);
  const base = api.__pin(api.__new(input.byteLength + 128, 1));
  new Uint16Array(api.memory.buffer, base, input.length).set(input);
  // Warm the lazy constants before counting allocations in the scanner.
  const expected = (input.length - delimiters) * 2;
  assert.equal(api.scanIndentRuns(base, 4096), expected, profile);
  const before = api.allocations.value;
  assert.equal(api.scanIndentRuns(base, 4096), expected, profile);
  const allocations = api.allocations.value - before;
  if (profile === "swar-control") assert.ok(allocations > 0n, profile);
  else assert.equal(allocations, 0n, profile);
  console.log(`${profile} allocated ${allocations} objects per 64 KiB of JSON indentation.`);
}
