import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleBlakeColumns } from "../../../transform/lib/blake-columns.js";

const [source] = process.argv.slice(2);
function load(changed = "") {
  const parser = new Parser();
  for (const name of ["compress", "constants", "compress_simd"]) {
    const text = readFileSync(join(source, name + ".ts"), "utf8");
    const changedText = name === changed ? text + "\nconst other: i32 = 1;\n" : text;
    parser.parseFile(changedText, "upstream/" + name + ".ts", false);
  }
  return parser;
}
const pinned = load();
assert.equal(scheduleBlakeColumns(pinned), true);
assert.ok(ASTBuilder.build(pinned.sources[0]).includes("u64(outCVPtr) + 32"));
assert.ok(ASTBuilder.build(pinned.sources[2]).includes("__asSimdBlakeTail(chunkDataPtr"));
assert.equal(scheduleBlakeColumns(pinned), false);
for (const altered of ["compress", "constants"]) {
  const parser = load(altered);
  const before = parser.sources.map(node => ASTBuilder.build(node));
  assert.equal(scheduleBlakeColumns(parser), false);
  assert.deepEqual(parser.sources.map(node => ASTBuilder.build(node)), before);
}
const tail = load("compress_simd");
const before = ASTBuilder.build(tail.sources[2]);
assert.equal(scheduleBlakeColumns(tail), true);
assert.equal(ASTBuilder.build(tail.sources[2]), before);
console.log("The automatic column rewrite recognized the pinned compressor and rejected altered source.");
