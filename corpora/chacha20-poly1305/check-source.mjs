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
for (const [file, rewrite] of [
  ["poly1305", parser => packPoly1305Words(parser, false)],
  ["chacha20", parser => packChaChaStream(parser)],
]) {
  let originalBody;
  for (const renamed of [false, true]) {
    const parser = new Parser();
    const path = renamed ? `renamed_${file}` : file;
    parser.parseFile(readFileSync(join(root, `assembly/${file}.ts`), "utf8"),
      `upstream/assembly/${path}.ts`, false);
    for (const dependency of ["assembly/util.ts", "common/const.ts"])
      parser.parseFile(readFileSync(join(root, dependency), "utf8"),
        `upstream/${dependency}`, false);
    assert.equal(rewrite(parser), 1, `${file} should follow verified content after relocation`);
    const body = ASTBuilder.build(parser.sources[0]);
    if (renamed) assert.equal(body, originalBody, `${file} changed after relocation`);
    else originalBody = body;
  }
}
let originalAead;
for (const renamed of [false, true]) {
  const parser = new Parser();
  for (const file of [cipher, auth, "assembly/chacha20poly1305.ts", "assembly/util.ts", "common/const.ts"]) {
    const path = renamed && file === "assembly/chacha20poly1305.ts"
      ? "assembly/renamed_aead.ts" : file;
    parser.parseFile(readFileSync(join(root, file), "utf8"), `upstream/${path}`, false);
  }
  assert.equal(prepareChaChaPoly(parser, "interleave-tail", "interleave", false)(), 1,
    "AEAD should follow verified source and imports after relocation");
  const bodies = parser.sources.map(source => ASTBuilder.build(source));
  if (renamed) assert.deepEqual(bodies, originalAead, "AEAD changed after relocation");
  else originalAead = bodies;
}
const ordinary = new Parser();
const ordinaryText = readFileSync("transform/__tests__/public-buffer-fixture.ts", "utf8");
for (const name of ["chacha20", "poly1305", "chacha20poly1305"])
  ordinary.parseFile(ordinaryText, `upstream/assembly/${name}.ts`, false);
assert.equal(packPoly1305Words(ordinary, false), 0);
assert.equal(packChaChaStream(ordinary), 0);
assert.equal(prepareChaChaPoly(ordinary, "interleave", undefined, false)(), 0);
console.log("The ChaCha20, Poly1305, and combined AEAD rewrites matched their pinned sources and rejected changed dependencies.");
