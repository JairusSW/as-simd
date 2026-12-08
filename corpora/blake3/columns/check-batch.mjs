import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleBlakeWholeBatch } from "../../../transform/lib/blake-columns.js";

const [dir] = process.argv.slice(2);
const sources = ["hasher_simd", "compress_simd", "compress", "constants"];
for (const changed of ["", ...sources]) {
  const parser = new Parser();
  for (const name of sources) {
    const file = readFileSync(join(dir, "plain-simd", "upstream", name + ".ts"), "utf8");
    parser.parseFile(file + (name === changed ? "\nconst changed = 1;\n" : ""), "upstream/" + name + ".ts", false);
  }
  const previous = parser.sources.map(source => ASTBuilder.build(source));
  assert.equal(scheduleBlakeWholeBatch(parser), changed === "");
  if (changed) assert.deepEqual(parser.sources.map(source => ASTBuilder.build(source)), previous);
}

async function load(profile) {
  const { instance } = await WebAssembly.instantiate(readFileSync(join(dir, profile + ".wasm")), {
    env: { abort() { throw Error("abort"); } },
  });
  return instance.exports;
}

const variants = await Promise.all(["target-control", "auto-batch"].map(load));
const bytes = Uint8Array.from({ length: 8192 }, (_, i) => (i * 11 + (i >> 5)) % 251);
for (const len of [4096, 2048, 4097, 2047, 0, 4096]) {
  for (const [offset, output] of [[1, 5001], [3, 1803], [1, 8192 - 16], [8192 - 1024, 5600]]) {
    const results = variants.map(e => {
      const start = e.memory.buffer.byteLength - bytes.length;
      const view = new Uint8Array(e.memory.buffer, start);
      view.set(bytes);
      let trapped = false;
      try {
        e.hash(start + offset, len, start + output);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [trapped, view.slice()];
    });
    assert.deepEqual(...results, "hash at " + len + " bytes");
  }
}
console.log("Exact chunk batches preserve digests, overlapping output, and buffer-boundary traps.");
