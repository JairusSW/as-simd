import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleSupplementaryUtf } from "../../../transform/lib/utf-supplementary.js";

const archive = new URL("./utf-as-ed2a0b27.tar.gz", import.meta.url).pathname;
const temporary = mkdtempSync(join(tmpdir(), "as-simd-utf-proof-"));
try {
  execFileSync("tar", ["-xzf", archive, "-C", temporary]);
  const original = Object.fromEntries(["utf8", "common", "tables"].map(name =>
    [name, readFileSync(join(temporary, "assembly/utf", `${name}.ts`), "utf8")]));
  function matches({ decoder = "utf8", common = original.common, tables = original.tables,
      location = "~lib/utf-as/assembly/utf/", includeCommon = true } = {}) {
    const parser = new Parser();
    parser.parseFile(original.utf8, `${location}${decoder}.ts`, false);
    if (includeCommon) parser.parseFile(common, `${location}common.ts`, false);
    parser.parseFile(tables, `${location}tables.ts`, false);
    return { matched: scheduleSupplementaryUtf(parser, "fused", undefined, "dot"), parser };
  }
  const stock = matches();
  assert.equal(stock.matched, true);
  const moved = matches({ decoder: "decoder", location: "~lib/moved/codec/" });
  assert.equal(moved.matched, true);
  assert.equal(moved.parser.sources[0].statements.length, stock.parser.sources[0].statements.length);
  assert.equal(matches({ includeCommon: false }).matched, false);
  assert.equal(matches({ common: original.common.replace("v128.splat<u8>(0x80)", "v128.splat<u8>(0x81)") }).matched, false);
  assert.equal(matches({ tables: original.tables.replace("0x0c, 0x02, 0x03, 0x01", "0x0d, 0x02, 0x03, 0x01") }).matched, false);
  const ordinary = new Parser();
  ordinary.parseFile(readFileSync("transform/__tests__/public-buffer-fixture.ts", "utf8") +
    "\nfunction utf8_to_utf16le(): void {}\n", "ordinary.ts", false);
  assert.equal(scheduleSupplementaryUtf(ordinary, "fused", undefined, "dot"), false);
  console.log("UTF supplementary tuning follows the decoder imports and rejects changed helpers and tables.");
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
