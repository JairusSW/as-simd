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

for (const mode of ["reuse", "reload"]) {
  const current = parse();
  assert.equal(scheduleSupplementaryUtf(current, "off", mode), true);
  const src = current.sources.find(source => source.internalPath.endsWith("/utf8"));
  const emitted = ASTBuilder.build(src);
  assert.match(emitted, /__asSimdUtfThree\(/);
  assert.doesNotMatch(emitted, /__asSimdUtfPrefix\(/);
  assert.equal(scheduleSupplementaryUtf(current, "off", mode), false);
}
for (const mode of ["two", "two-mixed", "two-window", "two-window-mixed", "two-window-probe"]) {
  const current = parse();
  assert.equal(scheduleSupplementaryUtf(current, "fused", mode, "hybrid-dot"), true);
  const src = current.sources.find(source => source.internalPath.endsWith("/utf8"));
  const emitted = ASTBuilder.build(src);
  assert.match(emitted, /__asSimdUtfTwo\(/);
  assert.match(emitted, /__asSimdUtfPrefix\(/);
  if (mode.startsWith("two-window")) assert.match(emitted, /pos \+= 60/);
  else assert.match(emitted, /endOfCpMask >>= 48/);
  assert.equal(scheduleSupplementaryUtf(current, "off", mode), false);
}
for (const schedule of ["words", "mixed", "loads", "mixed-loads", "gate", "load-gate", "adaptive"]) {
  for (const fixed of [undefined, "reuse", "two", "two-window"]) {
    const current = parse();
    assert.equal(scheduleSupplementaryUtf(current, "fused", fixed, "hybrid-dot", schedule), true);
    const src = current.sources.find(source => source.internalPath.endsWith("/utf8"));
    const emitted = ASTBuilder.build(src);
    assert.match(emitted, /const continuationMask: u64 = /);
    assert.match(emitted, /__asSimdUtfPrefix\(/);
    if (schedule !== "gate") {
      assert.match(emitted, /__asSimdUtfContinuation\(/);
      assert.doesNotMatch(emitted, /const cont0/);
    }
    if (schedule.endsWith("gate")) {
      assert.match(emitted, /const __asSimdUtfMaximum = /);
      assert.doesNotMatch(emitted, /const inv0/);
    }
    if (fixed === "reuse") assert.match(emitted, /__asSimdUtfThree\(/);
    if (fixed?.startsWith("two")) assert.match(emitted, /__asSimdUtfTwo\(/);
  }
}
const combined = parse();
assert.equal(scheduleSupplementaryUtf(combined, "fused", "reload"), true);
const combinedSource = ASTBuilder.build(combined.sources.find(source => source.internalPath.endsWith("/utf8")));
assert.match(combinedSource, /__asSimdUtfThree\(/);
assert.match(combinedSource, /__asSimdUtfPrefix\(/);

for (const name of dependencies) {
  const changed = parse(name);
  const before = changed.sources.map(source => ASTBuilder.build(source));
  assert.equal(scheduleSupplementaryUtf(changed), false, name);
  assert.equal(scheduleSupplementaryUtf(changed, "off", "reuse"), false, name);
  assert.equal(scheduleSupplementaryUtf(changed, "off", "two-window"), false, name);
  assert.equal(scheduleSupplementaryUtf(changed, "off", undefined, undefined, "words"), false, name);
  assert.deepEqual(changed.sources.map(source => ASTBuilder.build(source)), before);
}
const relocated = parse(undefined, true);
let matchedOwner;
assert.equal(scheduleSupplementaryUtf(relocated, "entry", ...Array(13).fill(undefined), path => { matchedOwner = path; }), true);
assert.equal(matchedOwner, "~lib/other/assembly/utf/utf8");
assert.equal(scheduleSupplementaryUtf(relocated), false, "do not insert a second prefix into a relocated copy");
assert.equal(scheduleSupplementaryUtf(parse("utf8", true)), false, "reject modified operations in a relocated copy");
console.log("Supplementary specialization accepted a relocated pinned AST and left modified operations untouched.");
