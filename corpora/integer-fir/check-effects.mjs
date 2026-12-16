import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const events = [];
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { record(tap) { events.push(tap); } },
  });
  const base = api.memory.grow(1) * 65536;
  api.effectful(base, base + 32);
  assert.deepEqual(events, [0, 1, 2, 3], file);
  events.length = 0;
  const output = new Uint8Array(api.memory.buffer, base, 16);
  output.fill(42);
  assert.throws(() => api.effectful(base, base + 65504), WebAssembly.RuntimeError, file);
  assert.deepEqual(events, [0, 1, 2], file);
  assert.ok(output.every(byte => byte === 42), file);
}
