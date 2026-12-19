import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { FunctionDeclaration, Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleUtfSwarTranscode } from "../../../transform/lib/utf-swar-transcode.js";

const files = ["utf8", "utf8_swar"];
const source = Object.fromEntries(files.map(name => [name,
  readFileSync(new URL(`./swar-proof/${name}.ts`, import.meta.url), "utf8")]));

function matches(changes = {}, mode = "bmp-entry", prefix = "~lib/utf-as/assembly/utf/") {
  const parser = new Parser();
  for (const name of files)
    parser.parseFile(changes[name] ?? source[name], `${prefix}${name}.ts`, false);
  return scheduleUtfSwarTranscode(parser, mode);
}

assert.equal(matches(), true);
assert.equal(matches({}, "bmp-entry", "~lib/renamed-package/codec/"), true);
const renamedFiles = new Parser();
renamedFiles.parseFile(source.utf8, "~lib/renamed-package/codec/scalar-codec.ts", false);
renamedFiles.parseFile(source.utf8_swar.replace('from "./utf8"', 'from "./scalar-codec"'),
  "~lib/renamed-package/codec/packed-transcode.ts", false);
assert.equal(scheduleUtfSwarTranscode(renamedFiles, "bmp-entry"), true);
assert.ok(renamedFiles.sources[1].statements.some(stmt => stmt instanceof FunctionDeclaration &&
  stmt.name.text === "__asSimdUtfOrdinaryDecode"));
const renamedChanged = new Parser();
renamedChanged.parseFile(source.utf8.replace("if (b0 < 0xC2)", "if (b0 < 0xC1)"),
  "~lib/renamed-package/codec/scalar-codec.ts", false);
renamedChanged.parseFile(source.utf8_swar.replace('from "./utf8"', 'from "./scalar-codec"'),
  "~lib/renamed-package/codec/packed-transcode.ts", false);
assert.equal(scheduleUtfSwarTranscode(renamedChanged, "bmp-entry"), false);
const doubled = new Parser();
for (const prefix of ["~lib/first/codec/", "~lib/second/codec/"])
  for (const name of files) doubled.parseFile(source[name], `${prefix}${name}.ts`, false);
assert.equal(scheduleUtfSwarTranscode(doubled, "bmp-entry"), true);
for (const name of ["first", "second"]) {
  const owner = doubled.sources.find(item => item.internalPath === `~lib/${name}/codec/utf8_swar`);
  assert.ok(owner?.statements.some(stmt => stmt instanceof FunctionDeclaration &&
    stmt.name.text === "__asSimdUtfOrdinaryDecode"));
}
const scalarRename = { utf8: source.utf8.replace(/\bb0\b/g, "lead") };
const swarRename = { utf8_swar: source.utf8_swar.replace(/\bout\b/g, "cursor") };
assert.equal(matches(scalarRename), true);
assert.equal(matches({ utf8: source.utf8.replace(/\bsrc\b/g, "input") }), true);
assert.equal(matches(swarRename), true);
assert.equal(matches(swarRename, "bmp"), false);
assert.equal(matches({ utf8_swar: source.utf8_swar.replace(/\bx\b/g, "bytes") }), true);
assert.equal(matches({ utf8: source.utf8 + "\nfunction unrelated(): i32 { return 7; }\n" }), true);
assert.equal(matches({ utf8_swar: source.utf8_swar + "\nfunction unrelated(): i32 { return 7; }\n" }), true);
assert.equal(matches({ utf8_swar: source.utf8_swar + '\nimport { unrelated } from "./elsewhere";\n' }), true);
assert.equal(matches({ utf8: source.utf8.replace("if (b0 < 0xC2)", "if (b0 < 0xC1)") }), false);
assert.equal(matches({ utf8_swar: source.utf8_swar.replace("if (len < 0) return -1;", "if (len < -1) return -1;") }), false);
assert.equal(matches({ utf8_swar: source.utf8_swar.replace("0xFF80FF80FF80FF80", "0xFF00FF00FF00FF00") }), false);
assert.equal(matches({ utf8_swar: source.utf8_swar.replace(/\bout\b/g, "load") }), false);
assert.equal(matches({ utf8: source.utf8.replace(/\bb0\b/g, "load") }), false);
assert.equal(matches({ utf8: source.utf8 + "\nfunction load<T>(ptr: usize): T { return 0; }\n" }), false);
assert.equal(matches({ utf8_swar: source.utf8_swar + "\nfunction __asSimdUtfDisjoint(): bool { return true; }\n" }), false);
assert.equal(matches({ utf8_swar: source.utf8_swar + "\nclass __asSimdUtfDisjoint {}\n" }), false);
console.log("SWAR transcode accepts unrelated declarations and rejects changed dependent operations.");
execFileSync(process.execPath, ["corpora/utf-as/native-simdutf/check-swar-relocation.mjs"],
  { stdio: "inherit" });
