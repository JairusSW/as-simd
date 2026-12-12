import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { packPoly1305Words } from "../../transform/lib/poly1305-words.js";

const root = process.argv[2];
const files = ["assembly/poly1305.ts", "assembly/util.ts", "common/const.ts"];
for (const changed of ["", ...files]) {
  const parser = new Parser();
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    parser.parseFile(text + (file === changed ? "\nconst changed = 1;\n" : ""), "upstream/" + file, false);
  }
  const before = parser.sources.map(source => ASTBuilder.build(source));
  assert.equal(packPoly1305Words(parser, false), changed ? 0 : 1, changed);
  const after = parser.sources.map(source => ASTBuilder.build(source));
  if (changed) assert.deepEqual(after, before);
  else assert.notDeepEqual(after, before);
}
console.log("Packed Poly1305 matched the pinned source and rejected changes to each dependency.");
