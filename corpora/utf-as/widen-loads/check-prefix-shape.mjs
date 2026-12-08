import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleSupplementaryUtf } from "../../../transform/lib/utf-supplementary.js";

const [utf] = process.argv.slice(2);
const dependencies = ["utf8", "common", "tables"];
const load = name => readFileSync(join(utf, "assembly", "utf", name + ".ts"), "utf8");

function parse(changed, relocate = false) {
  const parser = new Parser();
  for (const name of dependencies) {
    const text = load(name) + (name === changed ? "\nconst other: i32 = 1;\n" : "");
    const base = relocate ? "~lib/other/assembly/utf/" : "~lib/utf-as/assembly/utf/";
    parser.parseFile(text, base + name + ".ts", false);
  }
  return parser;
}

const exact = parse();
assert.equal(scheduleSupplementaryUtf(exact), true);
const decoder = exact.sources.find(source => source.internalPath.endsWith("/utf8"));
assert.match(ASTBuilder.build(decoder), /out \+= <usize>pos/);
assert.equal(scheduleSupplementaryUtf(exact), false, "do not insert a second prefix");

for (const placement of ["reentry", "adaptive", "fused"]) {
  const current = parse();
  assert.equal(scheduleSupplementaryUtf(current, placement), true);
  const src = current.sources.find(source => source.internalPath.endsWith("/utf8"));
  assert.ok(ASTBuilder.build(src).includes("continuationMask == 17216961135462248174"));
}

for (const name of dependencies) {
  const changed = parse(name);
  const before = changed.sources.map(source => ASTBuilder.build(source));
  assert.equal(scheduleSupplementaryUtf(changed), false, name);
  assert.deepEqual(changed.sources.map(source => ASTBuilder.build(source)), before);
}
assert.equal(scheduleSupplementaryUtf(parse(undefined, true)), false);
console.log("Supplementary specialization accepted the pinned AST and left modified sources untouched.");
