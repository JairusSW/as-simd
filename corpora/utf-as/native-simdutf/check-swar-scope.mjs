import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleUtfSwarTranscode } from "../../../transform/lib/utf-swar-transcode.js";

const files = ["utf8", "utf8_swar"];
const source = Object.fromEntries(files.map(name => [name,
  readFileSync(new URL(`./swar-proof/${name}.ts`, import.meta.url), "utf8")]));

function matches(changes = {}) {
  const parser = new Parser();
  for (const name of files)
    parser.parseFile(changes[name] ?? source[name], `~lib/utf-as/assembly/utf/${name}.ts`, false);
  return scheduleUtfSwarTranscode(parser, "bmp-entry");
}

assert.equal(matches(), true);
assert.equal(matches({ utf8: source.utf8 + "\nfunction unrelated(): i32 { return 7; }\n" }), true);
assert.equal(matches({ utf8_swar: source.utf8_swar + "\nfunction unrelated(): i32 { return 7; }\n" }), true);
assert.equal(matches({ utf8_swar: source.utf8_swar + '\nimport { unrelated } from "./elsewhere";\n' }), true);
assert.equal(matches({ utf8: source.utf8.replace("if (b0 < 0xC2)", "if (b0 < 0xC1)") }), false);
assert.equal(matches({ utf8_swar: source.utf8_swar.replace("if (len < 0) return -1;", "if (len < -1) return -1;") }), false);
assert.equal(matches({ utf8_swar: source.utf8_swar.replace("0xFF80FF80FF80FF80", "0xFF00FF00FF00FF00") }), false);
assert.equal(matches({ utf8: source.utf8 + "\nfunction load<T>(ptr: usize): T { return 0; }\n" }), false);
console.log("SWAR transcode accepts unrelated declarations and rejects changed dependent operations.");
