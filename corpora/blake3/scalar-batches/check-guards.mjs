import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, ...requested] = process.argv.slice(2);
const choices = requested.length ? requested : ["v8", "wago", "jsc"];
for (const engine of choices) {
  const profiles = requested.length ? ["control", engine] : [engine + "-control", engine + "-auto"];
  const binaries = profiles.map(profile => readFileSync(join(dir, "guards-" + profile + ".wasm")));
  assert.ok(!binaries[0].equals(binaries[1]), engine + " compressor control and candidate must differ");
  const pair = binaries.map(bytes => new WebAssembly.Module(bytes));
  const bytes = Uint8Array.from({ length: 8192 }, (_, i) => (i * 17 + (i >> 7)) % 251);
  for (const chunks of [2, 4, 5]) {
    for (const counter of [0n, 0xffffffffn, 0xffffffffffffffffn]) {
      for (const mode of [0, 16, 64]) {
        const disjointAndAliased = [[1, 6145, 7007], [1, 6145, 1031], [1, 6145, 6147]];
        const invalid = requested.length ? [[-1, 6145, 5991], [1, -1, 7007], [1, 6145, -1]] :
          [[7007, 6145, 5991], [1, 8192 - 17, 7007], [1, 6145, 8192 - 19]];
        for (const [src, key, dst] of [...disjointAndAliased, ...invalid]) {
          const observed = pair.map(module => {
            // A trap can leave the AssemblyScript shadow stack unbalanced.
            // Start each raw call with fresh runtime state.
            const { exports: api } = new WebAssembly.Instance(module, { env: { abort() { throw Error("abort"); } } });
            if (!requested.length) api.memory.grow(2);
            // Pin boxed fallback inputs and outputs away from allocator growth.
            const base = requested.length ? api.__pin(api.__new(bytes.length, 1)) : api.memory.buffer.byteLength - bytes.length;
            const view = new Uint8Array(api.memory.buffer, base, bytes.length);
            view.set(bytes);
            // An allocation during the compressor cannot make this address valid.
            const address = offset => offset === -1 ? 0xffff0000 : base + offset;
            let trapped = false;
            try {
              api["compress" + chunks + "Chunks"](address(src), address(key), counter, mode, address(dst));
            } catch (error) {
              assert.ok(error instanceof WebAssembly.RuntimeError, `${engine}/${chunks} at ${src},${key},${dst}: ${error}`);
              trapped = true;
            }
            // The control may grow memory while allocating boxed vectors.
            return { trapped, bytes: new Uint8Array(api.memory.buffer, base, bytes.length).slice() };
          });
          assert.deepEqual(...observed, engine + " at " + chunks + " chunks");
        }
      }
    }
  }
}
console.log("Scalar batch exports match the previous fallback for aliasing and traps, counters, and mode flags.");
