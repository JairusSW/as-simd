import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { readFileSync, writeFileSync } from "node:fs";

const out = "build/corpora";
b.setOptimizeLevel(3);
b.setShrinkLevel(0);
for (const profile of ["x64", "jsc"]) {
  const source = readFileSync(out + "/index-" + profile + ".wasm");
  for (const variant of ["repeat", "flatten"]) {
    const m = b.readBinary(source);
    m.setFeatures(
      b.Features.MVP |
        b.Features.SIMD128 |
        b.Features.BulkMemory |
        b.Features.SignExt |
        b.Features.MutableGlobals |
        b.Features.NontrappingFPToInt,
    );
    if (variant === "flatten")
      m.runPasses(["flatten", "local-cse", "simplify-locals", "vacuum"]);
    m.optimize();
    assert.ok(m.validate());
    writeFileSync(
      out + "/index-pipeline-" + profile + "-" + variant + ".wasm",
      m.emitBinary(),
    );
    m.dispose();
  }
}
