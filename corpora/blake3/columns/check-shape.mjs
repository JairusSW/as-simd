import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleBlakeColumns } from "../../../transform/lib/blake-columns.js";

const [source] = process.argv.slice(2);
function load(changed = "", edit = text => text + "\nconst other: i32 = 1;\n") {
  const parser = new Parser();
  for (const name of ["compress", "constants", "compress_simd"]) {
    const text = readFileSync(join(source, name + ".ts"), "utf8");
    const changedText = name === changed ? edit(text) : text;
    parser.parseFile(changedText, "upstream/" + name + ".ts", false);
  }
  return parser;
}
const pinned = load();
assert.equal(scheduleBlakeColumns(pinned), true);
assert.ok(ASTBuilder.build(pinned.sources[0]).includes("u64(outCVPtr) + 32"));
assert.ok(ASTBuilder.build(pinned.sources[2]).includes("__asSimdBlakeTail(chunkDataPtr"));
assert.equal(scheduleBlakeColumns(pinned), false);
for (const altered of ["compress", "constants", "compress_simd"]) {
  const parser = load(altered);
  const batchBefore = ASTBuilder.build(parser.sources[2]);
  assert.equal(scheduleBlakeColumns(parser), true);
  assert.ok(ASTBuilder.build(parser.sources[0]).includes("u64(outCVPtr) + 32"));
  assert.equal(ASTBuilder.build(parser.sources[2]), batchBefore);
}

const changedConstant = load("constants", text => text.replace("0x6A09E667", "9"));
assert.equal(scheduleBlakeColumns(changedConstant), true);
assert.ok(ASTBuilder.build(changedConstant.sources[0]).includes("(<i32>IV0"));

const dependent = load("compress", text => {
  const entry = text.indexOf("export function compressCV(");
  return text.slice(0, entry) + text.slice(entry).replace("v0+=v4+m0", "v0+=v5+m0");
});
const before = dependent.sources.map(node => ASTBuilder.build(node));
assert.equal(scheduleBlakeColumns(dependent), false);
assert.deepEqual(dependent.sources.map(node => ASTBuilder.build(node)), before);

console.log("Block columns matched the dataflow, with the pinned two-chunk tail checked separately.");
