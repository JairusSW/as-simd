import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleBlakePairedColumns, scheduleBlakeWholeBatch } from "../../../transform/lib/blake-columns.js";

const [dir, candidate = "auto-batch", profile, engine] = process.argv.slice(2);
const pairTail = candidate === "tail-prefix" ? "prefix" : candidate === "tail-suffix" ? "suffix" : undefined;
const parents = candidate === "parent-pair" ? "pair" : candidate === "parent-columns" ? "columns" : undefined;
const remainder = candidate === "remainder-scalar" ? "scalar" : candidate === "remainder-mixed" ? "mixed" :
  candidate === "remainder-auto" ? engine === "v8" ? "full-mixed" : "two-scalar" : undefined;
const mode = parents || remainder || candidate === "auto-three" ? profile : candidate === "auto-partial" ? profile ?? "partial" :
  candidate === "auto-tree" ? "tree" : "exact";
const sources = ["hasher_simd", "compress_simd", "compress", "constants"];
for (const changed of ["", ...sources]) {
  const parser = new Parser();
  for (const name of sources) {
    const file = readFileSync(join(dir, "plain-simd", "upstream", name + ".ts"), "utf8");
    parser.parseFile(file + (name === changed ? "\nconst changed = 1;\n" : ""), "upstream/" + name + ".ts", false);
  }
  const previous = parser.sources.map(source => ASTBuilder.build(source));
  if (pairTail) {
    assert.equal(scheduleBlakeWholeBatch(parser, "0", false, pairTail), changed === "");
    if (changed) assert.deepEqual(parser.sources.map(source => ASTBuilder.build(source)), previous);
    continue;
  }
  if (candidate === "auto-pair") {
    assert.equal(scheduleBlakeWholeBatch(parser, "0", true), changed === "");
    assert.equal(scheduleBlakePairedColumns(parser), changed !== "compress_simd" && changed !== "constants");
    if (changed === "compress_simd" || changed === "constants")
      assert.deepEqual(parser.sources.map(source => ASTBuilder.build(source)), previous);
    continue;
  }
  assert.equal(scheduleBlakeWholeBatch(parser, mode, false, undefined, parents, remainder), changed === "");
  if (changed) assert.deepEqual(parser.sources.map(source => ASTBuilder.build(source)), previous);
}

async function load(profile) {
  const { instance } = await WebAssembly.instantiate(readFileSync(join(dir, profile + ".wasm")), {
    env: { abort() { throw Error("abort"); } },
  });
  return instance.exports;
}

const variants = await Promise.all(["target-control", candidate].map(load));
const span = mode === "exact" ? 8192 : 65536;
for (const e of variants) if (mode !== "exact") e.memory.grow(1);
const bytes = Uint8Array.from({ length: span }, (_, i) => (i * 11 + (i >> 5)) % 251);
const sizes = mode === "exact" ? [] : [8192, 12288, 16384, 20480, 24576, 61440, 65536, 8191, 8193];
if (mode.startsWith("partial")) sizes.push(3073, 3135, 3136, 3137, 4095, 7169, 7232, 12287, 65535);
if (candidate === "auto-three") sizes.push(2049, 2111, 2112, 2113, 3072, 6145, 7168, 10243, 15360, 64512);
if (pairTail) sizes.push(1023, 1024, 1025, 1087, 1088, 1089, 1535, 1536, 1537, 1983, 1984, 1985);
if (remainder) sizes.push(4097, 4159, 4160, 4161, 5119, 5120, 5121, 6143, 6144, 6145, 8193, 13312, 64512);
for (const len of [4096, 2048, 4097, 2047, 0, ...sizes, 4096]) {
  const addresses = [[0, 5001], [3, 1803], [1, span - 16], [span - 1024, 5600]];
  if ((mode.startsWith("partial") || candidate === "auto-three" || pairTail || remainder) && len > 0) {
    addresses.push([span - len, 671], [span - len + 1, 671]);
  }
  for (const [offset, output] of addresses) {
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
