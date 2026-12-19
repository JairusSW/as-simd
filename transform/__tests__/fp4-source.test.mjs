import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { fp4Source } from "../lib/fp4.js";

const source = readFileSync("assembly/float/dot.ts", "utf8");
const table = readFileSync("assembly/float/tables.ts", "utf8");
const changedWord = source.replace("fp4LookupFour(lo, table) + fp4LookupFour(hi, table)",
  "fp4LookupFour(lo, table) - fp4LookupFour(hi, table)");
const changedDot = source.replace("let total: i64 = 0;", "let total: i64 = 1;");
const changedHelper = source.replace("0xc8643210", "0xc8643211");
const changedTable = table.replace("0, 1, 2, 3, 4, 6, 8, 12", "0, 2, 2, 3, 4, 6, 8, 12");
assert.notEqual(changedWord, source);
assert.notEqual(changedDot, source);
assert.notEqual(changedHelper, source);
assert.notEqual(changedTable, table);

function parse(parser, text, path, tableText = table) {
  parser.parseFile(text, path, false);
  parser.parseFile(tableText, path.replace(/[^/]+\.ts$/, "tables.ts"), false);
}

function match(text, path, tableText = table) {
  const parser = new Parser();
  parse(parser, text, path, tableText);
  return fp4Source(parser);
}

assert.ok(match(source, "assembly/float/dot.ts"));
assert.ok(match(source, "~lib/renamed-float/assembly/float/packed-dot.ts"));
assert.ok(match(source + "\nconst unrelated: u32 = 1;\n", "~lib/renamed-float/packed-dot.ts"));
assert.equal(match(changedWord, "assembly/float/dot.ts"), undefined);
assert.equal(match(changedDot, "~lib/renamed-float/packed-dot.ts"), undefined);
assert.equal(match(changedHelper, "~lib/renamed-float/packed-dot.ts"), undefined);
assert.equal(match(source, "~lib/renamed-float/packed-dot.ts", changedTable), undefined);
const incomplete = new Parser();
incomplete.parseFile(source, "assembly/float/dot.ts", false);
assert.equal(fp4Source(incomplete), undefined);

const parser = new Parser();
parse(parser, changedWord, "assembly/float/dot.ts");
parse(parser, source, "~lib/renamed-float/packed-dot.ts");
assert.equal(fp4Source(parser)?.internalPath, "~lib/renamed-float/packed-dot");
console.log("FP4 tuning follows proven arithmetic across package paths and rejects changed operations.");
