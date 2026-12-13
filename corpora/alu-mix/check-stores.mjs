import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const variableRotates = files[0] === "--rotate-distances";
if (variableRotates) files.shift();
const distances = variableRotates
  ? [-2147483648, -65, -1, ...Array.from({ length: 65 }, (_, i) => i), 2147483647]
  : [0];
const suites = files.length ? [files] : ["auto", "auto-packed"].map(stem =>
  ["plain", "0", "1", "jsc"].map(mode => "build/corpora/alu-mix/" + stem + "-" + mode + ".wasm"));
for (const suite of suites) {
  assert.ok(suite.length >= 2);
  const variants = [];
  for (const path of suite) {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(path), {env: {abort() { throw Error("abort"); }}});
    api.memory.grow(1);
    variants.push(api);
  }
  const end = variants[0].memory.buffer.byteLength;
  for (const fn of Object.keys(variants[0]).filter(k => typeof variants[0][k] === "function" && !k.startsWith("__"))) {
    for (const n of [0, 1, 3, 4, 5, 8, 9]) {
      for (const [dst, src] of [
        [2, 1],
        [1, 9],
        [7, 7],
        [end - 9, 1],
        [1, end - 9],
        [end - 58, 7],
        [7, end - 58],
        [0xfffffff9, 1],
        [1, 0xfffffff9],
      ]) {
        for (const distance of distances) {
          const results = variants.map((api) => {
            const bytes = new Uint8Array(api.memory.buffer);
            for (let i = 0; i < 192; i++)
              bytes[i] = bytes[end - 192 + i] = i * 43 + 7;
            let trapped = false;
            try {
              api[fn](dst, src, distance, n);
            } catch (e) {
              if (!(e instanceof WebAssembly.RuntimeError)) throw e;
              trapped = true;
            }
            return [trapped, bytes.slice(0, 192), bytes.slice(-192)];
          });
          for (const result of results.slice(1))
            assert.deepEqual(result, results[0], `${fn} at distance ${distance}`);
        }
      }
    }
  }
}
console.log(
  "Mixed schedules preserved tails, overlap, traps and all partial writes.",
);
