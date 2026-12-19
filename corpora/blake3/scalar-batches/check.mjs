import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { scheduleBlakeScalarBatches } from "../../../transform/lib/blake-columns.js";

const [sources] = process.argv.slice(2);
const names = ["compress_simd", "compress", "constants"];
for (const schedule of ["calls", "local"]) {
  let originalBody;
  for (const renamed of [false, true]) {
    for (const changed of ["", ...names]) {
      const parser = new Parser();
      for (const name of names) {
        const text = readFileSync(join(sources, name + ".ts"), "utf8");
        const path =
          renamed && name === "compress_simd" ? "renamed_simd" : name;
        parser.parseFile(
          text + (changed === name ? "\nconst changed = 1;\n" : ""),
          "upstream/" + path + ".ts",
          false,
        );
      }
      const before = parser.sources.map((source) => ASTBuilder.build(source));
      assert.equal(scheduleBlakeScalarBatches(parser, schedule), !changed);
      if (changed)
        assert.deepEqual(
          parser.sources.map((source) => ASTBuilder.build(source)),
          before,
        );
      else {
        const body = ASTBuilder.build(parser.sources[0]);
        assert.equal((body.match(/if \(inputEnd <= limit/g) ?? []).length, 3);
        if (renamed)
          assert.equal(
            body,
            originalBody,
            "renaming the SIMD source changed the scalar schedule",
          );
        else originalBody = body;
      }
    }
  }
}
console.log(
  "Scalar batches followed renamed SIMD sources and rejected changed dependencies.",
);
