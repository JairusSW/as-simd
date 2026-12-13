import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf";
const modes = ["control", "fields", "entry", "resume"];
const engines = process.argv.length > 2 ? process.argv.slice(2) : ["v8", "jsc", "wago"];
for (const engine of engines) {
  const apis = await Promise.all(modes.map(async mode => {
    const path = join(root, `encode-two-check-${mode}-${engine}.wasm`);
    const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    api.memory.grow(1);
    return api;
  }));

  function compare(text, src = 1, dst = 8195, mutate = undefined, valid = true) {
    const input = Buffer.from(text, "utf16le");
    const expected = valid ? Buffer.from(text) : undefined;
    let reference;
    for (const api of apis) {
      const memory = new Uint8Array(api.memory.buffer);
      const base = memory.length - 65536;
      const page = Buffer.from(api.memory.buffer, base);
      page.fill(0xaa);
      input.copy(page, src);
      const row = api.packingRow();
      const saved = memory.slice(row, row + 17);
      if (mutate) mutate(memory, row);
      let result;
      try {
        result = api.encodeBatch(base + src, text.length, base + dst, 1);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
        result = "trap";
      }
      if (expected) {
        assert.equal(result, expected.length);
        assert.deepEqual(page.subarray(dst, dst + result), expected);
      }
      const actual = [result, page.slice()];
      if (reference) assert.deepEqual(actual, reference, `${engine} ${src} ${dst} ${text.length}`);
      else reference = actual;
      memory.set(saved, row);
    }
  }

  const alphabet = Array.from({ length: 0x780 }, (_, i) => String.fromCharCode(i + 0x80)).join("");
  compare(alphabet);
  for (let prefix = 0; prefix < 17; prefix++) {
    compare("a".repeat(prefix) + alphabet + "世𐐷.");
    compare("世".repeat(prefix) + alphabet + "a");
  }
  // Every ASCII/two-byte lane pattern reaches the regular packing table.
  for (let start = 0; start < 256; start += 32) {
    let text = "";
    for (let pattern = start; pattern < start + 32; pattern++)
      for (let lane = 0; lane < 8; lane++) text += (pattern & (1 << lane)) ? "a" : "\u07ff";
    compare(text);
  }
  const run = alphabet.slice(0, 128);
  for (const [src, dst] of [[1, 1], [1, 17], [17, 1], [1, 65517], [1, 65280], [1, 65279], [65279, 1], [65281, 1]])
    compare(run, src, dst, undefined, false);
  compare(run + "\ud800" + run, 1, 8195, undefined, false);
  compare(run, 1, 8195, (memory, row) => { memory[row] = 7; }, false);
  compare(run, 1, 8195, (memory, row) => { memory[row + 1] = 2; }, false);
  compare(run, 1, 8195, (memory, row) => { memory[row + 12] = 0; }, false);
  console.log(`${engine} passed all two-byte values, mixed widths, live table edits, overlap and page edges.`);
}
