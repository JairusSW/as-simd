import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "../../transform/lib/visitor.js";

const out = "build/corpora";
class ReadBody extends ExpressionRewriter {
  constants = new Map();
  loop = false;
  eligible = true;
  rewrite(expr) {
    const id = b.getExpressionId(expr);
    if (id === b.LoopId) this.loop = true;
    if ([b.CallId, b.CallIndirectId, b.CallRefId].includes(id))
      this.eligible = false;
    if (id === b.ConstId && b.getExpressionType(expr) === b.v128) {
      const key = b.getExpressionInfo(expr).value.join(",");
      this.constants.set(key, (this.constants.get(key) ?? 0) + 1);
    }
    return expr;
  }
}
class LiftConstants extends ExpressionRewriter {
  constructor(m, keys, arity) {
    super(m);
    this.keys = keys;
    this.arity = arity;
  }
  rewrite(expr) {
    const id = b.getExpressionId(expr);
    if (id === b.ConstId && b.getExpressionType(expr) === b.v128) {
      const slot = this.keys.indexOf(b.getExpressionInfo(expr).value.join(","));
      if (slot >= 0) return this.module.local.get(this.arity + slot, b.v128);
    }
    if (id === b.LocalGetId || id === b.LocalSetId) {
      const index = b.getExpressionInfo(expr).index;
      if (index >= this.arity) {
        const set =
          id === b.LocalGetId
            ? b._BinaryenLocalGetSetIndex
            : b._BinaryenLocalSetSetIndex;
        set(expr, index + this.keys.length);
      }
    }
    return expr;
  }
}
for (const profile of ["x64", "jsc"])
  for (const limit of [2, 6]) {
    const m = b.readBinary(readFileSync(out + "/index-" + profile + ".wasm"));
    m.setFeatures(
      m.getFeatures() |
        b.Features.SIMD128 |
        b.Features.BulkMemory |
        b.Features.SignExt,
    );
    const count = m.getNumFunctions();
    let changed = 0;
    for (let i = 0; i < count; i++) {
      const f = m.getFunctionByIndex(i);
      const info = b.getFunctionInfo(f);
      if (!info.body) continue;
      const read = new ReadBody(m);
      read.visit(info.body);
      if (!read.loop || !read.eligible) continue;
      const keys = [...read.constants]
        .filter(([, n]) => n >= 3)
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([k]) => k);
      if (!keys.length) continue;
      const params = b.expandType(info.params);
      const name = "with-constants-" + i;
      const lift = new LiftConstants(m, keys, params.length);
      m.addFunction(
        name,
        b.createType(params.concat(keys.map(() => b.v128))),
        info.results,
        info.vars,
        lift.visit(m.copyExpression(info.body)),
      );
      const args = params.map((t, i) => m.local.get(i, t));
      for (const key of keys)
        args.push(m.v128.const(key.split(",").map(Number)));
      b._BinaryenFunctionSetBody(f, m.call(name, args, info.results));
      changed++;
    }
    assert.ok(changed && m.validate());
    writeFileSync(
      out + "/index-constants-" + profile + "-" + limit + ".wasm",
      m.emitBinary(),
    );
    console.log(profile, limit, changed + " workers");
    m.dispose();
  }
