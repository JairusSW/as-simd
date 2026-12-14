import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fp4PairSource } from "../../transform/lib/fp4.js";

const [root, profile] = process.argv.slice(2);
assert.ok(profile === "direct" || profile === "compact");
const path = join(root, "assembly/float/dot.ts");
const source = readFileSync(path, "utf8");
const original = /@inline function fp4LookupFour\([^]*?(?=\n@inline export function dotFP4Block(?:QuarterUnits)?\()/;
assert.match(source, original);
assert.equal(source.match(/const table = fp4ProductTable\(\);/g)?.length, 2);
writeFileSync(path, source.replace(original, fp4PairSource(profile === "compact") + "\n")
  .replace("fp4ProductTable, ", "")
  .replaceAll("const table = fp4ProductTable();", "const table = fp4PairProductTable();"));
