import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const modules = await Promise.all(files.map(async file =>
  (await WebAssembly.instantiate(readFileSync(file))).instance.exports));
for (const op of Object.keys(modules[0]).filter(name => name !== "memory")) {
  for (const count of [0, 1, 3, 4, 9, 0x0fffffff, 0x10000000, 0xffffffff]) {
    for (const [dst, a, b] of [[65504, 8, 5], [65503, 65505, 1], [1, 65503, 65505],
      [65530, 1, 0xfffffff8], [0xfffffff8, 2, 1], [65504, 65504, 65504]]) {
      const results = modules.map(api => {
        if (!api.memory.buffer.byteLength) api.memory.grow(1);
        const bytes = new Uint8Array(api.memory.buffer);
        for (let i = 0; i < 80; i++) bytes[i] = bytes[65536-80+i] = 193*i+19;
        let trapped = false;
        try { api[op](dst, a, b, count); }
        catch (e) { assert.ok(e instanceof WebAssembly.RuntimeError); trapped = true; }
        return [trapped, bytes.slice(0, 80), bytes.slice(65536-80, 65536)];
      });
      for (const actual of results.slice(1)) assert.deepEqual(actual, results[0], op + " " + count);
    }
  }
}
