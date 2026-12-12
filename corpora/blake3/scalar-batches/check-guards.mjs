import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, ...requested] = process.argv.slice(2);
const choices = requested.length ? requested : ["v8", "wago", "jsc"];
for (const engine of choices) {
  const profiles = requested.length ? ["control", engine] : [engine + "-control", engine + "-auto"];
  const pair = await Promise.all(profiles.map(async profile => {
    const wasm = readFileSync(join(dir, "guards-" + profile + ".wasm"));
    const { instance } = await WebAssembly.instantiate(wasm, { env: { abort() { throw Error("abort"); } } });
    instance.exports.memory.grow(2);
    return instance.exports;
  }));
  const bytes = Uint8Array.from({ length: 8192 }, (_, i) => (i * 17 + (i >> 7)) % 251);
  for (const chunks of [2, 4, 5]) {
    for (const counter of [0n, 0xffffffffn, 0xffffffffffffffffn]) {
      for (const mode of [0, 16, 64]) {
        for (const [src, key, dst] of [
          [1, 6145, 7007], [1, 6145, 1031], [1, 6145, 6147],
          [7007, 6145, 5991], [1, 8192 - 17, 7007], [1, 6145, 8192 - 19],
        ]) {
          const observed = pair.map(exports => {
            const base = exports.memory.buffer.byteLength - bytes.length;
            const view = new Uint8Array(exports.memory.buffer, base);
            view.set(bytes);
            let trapped = false;
            try {
              exports["compress" + chunks + "Chunks"](base + src, base + key, counter, mode, base + dst);
            } catch (error) {
              assert.ok(error instanceof WebAssembly.RuntimeError);
              trapped = true;
            }
            return { trapped, bytes: view.slice() };
          });
          assert.deepEqual(...observed, engine + " at " + chunks + " chunks");
        }
      }
    }
  }
}
console.log("Scalar batch exports match the previous fallback for aliasing and traps, counters, and mode flags.");
