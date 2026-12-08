import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleBlakeScalarBatches } from "../../../transform/lib/blake-columns.js";

const [sources] = process.argv.slice(2);
const names = ["compress_simd", "compress", "constants"];
for (const schedule of ["calls", "local"]) {
  for (const changed of ["", ...names]) {
    const parser = new Parser();
    for (const name of names) {
      const text = readFileSync(join(sources, name + ".ts"), "utf8");
      parser.parseFile(text + (changed === name ? "\nconst changed = 1;\n" : ""), "upstream/" + name + ".ts", false);
    }
    const before = parser.sources.map(source => ASTBuilder.build(source));
    assert.equal(scheduleBlakeScalarBatches(parser, schedule), !changed);
    if (changed) assert.deepEqual(parser.sources.map(source => ASTBuilder.build(source)), before);
    else assert.equal((ASTBuilder.build(parser.sources[0]).match(/if \(inputEnd <= limit/g) ?? []).length, 3);
  }
}
console.log("Scalar batch schedules matched the pinned compressor and rejected changed dependencies.");
