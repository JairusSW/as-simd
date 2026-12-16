import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "../../transform/lib/visitor.js";

const [dir, arch = "x64"] = process.argv.slice(2);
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
  ...(arch === "x64" ? [["width32", 256], ["width64", 512]] : []),
]) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  assert.ok(WebAssembly.validate(bytes), profile);
  const object = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(object).filter(
    (entry) => entry.module === "as-simd" || entry.module === "as-simd-span",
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

for (const [profile, prefix] of [["span", ""], ["span-memory", "memory."], ["span-memory256", "memory256."]]) {
  const span = b.readBinary(readFileSync(`${dir}/${profile}.wasm`));
  const spans = new Set(
    Array.from({ length: span.getNumFunctions() }, (_, i) =>
      b.getFunctionInfo(span.getFunctionByIndex(i)),
    )
      .filter((info) => info.module === "as-simd-span")
      .map((info) => {
        assert.ok(info.base.startsWith(prefix), profile);
        return info.name;
      }),
  );
  assert.equal(spans.size, kernels.length);
  class SpanCheck extends ExpressionRewriter {
    calls = 0;
    rewrite(expr) {
      if (
        b.getExpressionId(expr) === b.CallId &&
        spans.has(b.getExpressionInfo(expr).target)
      )
        this.calls++;
      return expr;
    }
  }
  for (const name of kernels) {
    const exported = b.getExportInfo(span.getExport(name));
    const func = span.getFunction(exported.value);
    const check = new SpanCheck(span);
    check.runFunction(func);
    assert.equal(check.calls, 1, name);
    assert.match(b.emitText(b.getFunctionInfo(func).body), /v128.store/, name);
  }
  span.dispose();

}

if (arch === "arm64") {
  const load = profile => b.readBinary(readFileSync(`${dir}/${profile}.wasm`));
  const auto = load("span-auto");
  const span = load("span");
  const mixed = load("span-memory");
  const control = load("control");
  class ResolveImports extends ExpressionRewriter {
    imports = [];
    rewrite(expr) {
      if (b.getExpressionId(expr) !== b.CallId) return expr;
      const { target } = b.getExpressionInfo(expr);
      const imported = b.getFunctionInfo(this.module.getFunction(target));
      if (imported.module === "as-simd-span") {
        this.imports.push(imported.base);
        const args = b.getExpressionInfo(expr).operands;
        return this.module.call("span", args, b.i32);
      }
      return expr;
    }
  }
  function snapshot(module, kernel) {
    const rewriter = new ResolveImports(module);
    const { value } = b.getExportInfo(module.getExport(kernel));
    const fn = module.getFunction(value);
    rewriter.runFunction(fn);
    return { body: b.emitText(b.getFunctionInfo(fn).body), imports: rewriter.imports };
  }
  for (const kernel of kernels) {
    const selected = kernel === "morphologyHorizontalMax" ? mixed : kernel === "raidParity" ? control : span;
    assert.deepEqual(snapshot(auto, kernel), snapshot(selected, kernel), kernel);
  }
  for (const module of [auto, span, mixed, control]) module.dispose();
}

const schedules = ["", "memory.", "memory256."];
const contract = b.parseText(`(module
  ${schedules.map((prefix, index) => `
    (import "as-simd-span" "${prefix}i16.sub" (func $span${index} (param i32 i32 i32 i32) (result i32)))`).join("")}
  (memory (export "memory") 1 1)
  ${schedules.map((_, index) => `
    (func (export "probe${index}") (param i32 i32 i32 i32) (result i32)
      (call $span${index} (local.get 0) (local.get 1) (local.get 2) (local.get 3)))`).join("")})`);
writeFileSync(`${dir}/span-contract.wasm`, contract.emitBinary());
contract.dispose();
