import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { packPoly1305Words } from "../../transform/lib/poly1305-words.js";
import { packChaChaStream } from "../../transform/lib/chacha20-stream.js";

const root = process.argv[2];
for (const [source, rewrite] of [
  ["assembly/poly1305.ts", parser => packPoly1305Words(parser, false)],
  ["assembly/chacha20.ts", packChaChaStream],
]) {
  const files = [source, "assembly/util.ts", "common/const.ts"];
  for (const changed of ["", ...files]) {
    const parser = new Parser();
    for (const file of files) {
      const text = readFileSync(join(root, file), "utf8");
      parser.parseFile(text + (file === changed ? "\nconst changed = 1;\n" : ""), "upstream/" + file, false);
    }
    const before = parser.sources.map(item => ASTBuilder.build(item));
    assert.equal(rewrite(parser), changed ? 0 : 1, changed);
    const after = parser.sources.map(item => ASTBuilder.build(item));
    if (changed) assert.deepEqual(after, before);
    else assert.notDeepEqual(after, before);
  }
}
console.log("The ChaCha20 and Poly1305 rewrites matched their pinned sources and rejected changed dependencies.");
