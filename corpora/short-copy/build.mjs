import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "../../transform/lib/visitor.js";

const out = "build/corpora/short-copy";
mkdirSync(out, { recursive: true });
execFileSync("node_modules/.bin/asc", [
  "corpora/short-copy/hand.ts",
  "--config",
  "none",
  "-O3",
  "--enable",
  "simd",
  "-o",
  out + "/hand.wasm",
]);
const hand = b.readBinary(readFileSync(out + "/hand.wasm"));
for (const name of ["twitter", "citm_catalog", "canada"]) {
  for (const variant of ["control", "fixed", "ranges"]) {
    const model = b.readBinary(
      readFileSync("build/corpora/models/" + name + "-x64.wasm"),
    );
    const helper = "__as_simd_copy";
    class ReplaceCopies extends ExpressionRewriter {
      rewrite(expr) {
        if (b.getExpressionId(expr) !== b.MemoryCopyId) return expr;
        const { dest, source, size } = b.getExpressionInfo(expr);
        if (b.getExpressionId(size) === b.ConstId) return expr;
        return model.call(helper, [dest, source, size], b.none);
      }
    }
    if (variant !== "control") {
      new ReplaceCopies(model).run();
      const exported = b.getExportInfo(hand.getExport(variant));
      const fn = b.getFunctionInfo(hand.getFunction(exported.value));
      model.addFunction(
        helper,
        fn.params,
        fn.results,
        fn.vars,
        model.copyExpression(fn.body),
      );
    }
    model.setFeatures(b.Features.All);
    assert.ok(model.validate());
    writeFileSync(
      out + "/" + name + "-" + variant + ".wasm",
      model.emitBinary(),
    );
    model.dispose();
  }
}
hand.dispose();
