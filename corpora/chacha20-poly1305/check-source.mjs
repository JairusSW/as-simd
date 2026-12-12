import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { packPoly1305Words } from "../../transform/lib/poly1305-words.js";
import { packChaChaStream } from "../../transform/lib/chacha20-stream.js";
import { prepareChaChaPoly } from "../../transform/lib/chacha20-poly1305.js";

const root = process.argv[2];
const cipher = "assembly/chacha20.ts";
const auth = "assembly/poly1305.ts";
for (const [sources, rewrite] of [
  [[auth], parser => packPoly1305Words(parser, false)],
  [[cipher], packChaChaStream],
  [[cipher, auth, "assembly/chacha20poly1305.ts"], parser => prepareChaChaPoly(parser, "interleave", undefined, false)()],
  [[cipher, auth, "assembly/chacha20poly1305.ts"], parser => prepareChaChaPoly(parser, "interleave-tail", "interleave", false)()],
  [[cipher, auth, "assembly/chacha20poly1305.ts"], parser => prepareChaChaPoly(parser, undefined, "interleave", false)()],
  [[cipher, auth, "assembly/chacha20poly1305.ts"], parser => prepareChaChaPoly(parser, "interleave-tail", "interleave", false, "copy")()],
]) {
  const files = [...sources, "assembly/util.ts", "common/const.ts"];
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
console.log("The ChaCha20, Poly1305, and combined AEAD rewrites matched their pinned sources and rejected changed dependencies.");
