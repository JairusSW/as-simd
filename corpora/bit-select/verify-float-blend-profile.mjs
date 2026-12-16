import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, engine] = process.argv.slice(2);
if (engine !== "wago") {
  assert.deepEqual(readFileSync(`${dir}/selected.wasm`), readFileSync(`${dir}/ceil.wasm`));
} else {
  const bytes = process.env.AS_SIMD_BYTE_BLEND_CORPUS === "1";
  const kernels = bytes ? ["featureQuarter", "lumaQuarter", "featureMean", "exposureBytes"]
    : ["dryWetMix", "lumaBlendQuarter", "centerChannel", "exposureMean"];
  function isolated(profile, name) {
    const m = b.readBinary(readFileSync(`${dir}/${profile}.wasm`));
    m.setFeatures(b.Features.SIMD128 | b.Features.MutableGlobals | b.Features.SignExt);
    for (const other of kernels) if (other !== name) m.removeExport(other);
    m.runPasses(["remove-unused-module-elements", "vacuum"]);
    const wasm = m.emitBinary();
    m.dispose();
    return wasm;
  }
  for (const name of kernels) {
    const measured = name === kernels[0] ? "half-up" : "ceil";
    assert.deepEqual(isolated("selected", name), isolated(measured, name), name);
  }
}
