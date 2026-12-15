import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "../../transform/lib/visitor.js";

const [dir] = process.argv.slice(2);
const kernels = [
  "pcmMix",
  "pcmResidual",
  "pcmMagnitude",
  "lumaBlend",
  "morphologyHorizontalMax",
  "bitmapDifference",
  "raidParity",
];
for (const [profile, bits] of [
  ["plain", 0],
  ["hand", 0],
  ["control", 0],
  ["width32", 256],
  ["width64", 512],
]) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  assert.ok(WebAssembly.validate(bytes), profile);
  const object = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(object).filter(
    (entry) => entry.module === "as-simd",
  );
  if (bits === 0) {
    assert.equal(imports.length, 0, profile);
    continue;
  }
  assert.ok(
    imports.some((entry) => entry.name === `v${bits}.store`),
    profile,
  );
  assert.ok(
    imports.some((entry) => entry.name === `v${bits}.load`),
    profile,
  );
  const module = b.readBinary(bytes);
  const wideFunctions = new Map(
    Array.from({ length: module.getNumFunctions() }, (_, i) =>
      b.getFunctionInfo(module.getFunctionByIndex(i)),
    )
      .filter((info) => info.module === "as-simd")
      .map((info) => [info.base, info.name]),
  );
  const store = wideFunctions.get(`v${bits}.store`);
  const load = wideFunctions.get(`v${bits}.load`);
  const direct = new Set(
    [...wideFunctions]
      .filter(([name]) => name.endsWith(".memory"))
      .map(([, name]) => name),
  );
  class CursorCheck extends ExpressionRewriter {
    stores = 0;
    direct = 0;
    rewrite(expr) {
      if (b.getExpressionId(expr) !== b.CallId) return expr;
      const call = b.getExpressionInfo(expr);
      if (call.target === load || call.target === store) {
        const address = call.operands.at(-1);
        assert.equal(
          b.getExpressionId(address),
          b.LocalGetId,
          `${profile} deferred pointer`,
        );
        this.stores += Number(call.target === store);
      }
      if (direct.has(call.target)) this.direct++;
      return expr;
    }
  }
  for (const name of kernels) {
    const exported = b.getExportInfo(module.getExport(name));
    const func = module.getFunction(exported.value);
    const cursors = new CursorCheck(module);
    cursors.runFunction(func);
    if (name === "morphologyHorizontalMax" || name === "raidParity")
      assert.ok(cursors.stores, name);
    else assert.ok(cursors.direct, name);
    const text = b.emitText(b.getFunctionInfo(func).body);
    assert.match(text, /v128.store/, `missing plain fallback for ${name}`);
  }
  module.dispose();
}
