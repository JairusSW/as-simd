import b from "assemblyscript/binaryen";
import { Transform } from "assemblyscript/dist/transform.js";
import { ExpressionRewriter } from "../../transform/lib/visitor.js";
import { integerConstantValue } from "../../transform/lib/swar.js";

function comparison(e) {
  const cmp = b.getExpressionInfo(e);
  if (cmp.id !== b.BinaryId || ![b.EqInt64, b.NeInt64].includes(cmp.op)) return;
  const load = b.getExpressionInfo(cmp.left);
  const literal = integerConstantValue(cmp.right, 64);
  if (
    load.id !== b.LoadId ||
    load.bytes !== 8 ||
    literal === null ||
    load.isAtomic
  )
    return;
  const p = b.getExpressionInfo(load.ptr);
  if (p.id !== b.LocalGetId || p.type !== b.i32) return;
  return {
    literal,
    offset: load.offset,
    index: p.index,
    eq: cmp.op === b.EqInt64,
  };
}
class Pairs extends ExpressionRewriter {
  count = 0;
  rewrite(e) {
    const n = b.getExpressionInfo(e);
    if (n.id !== b.IfId || n.type !== b.i32 || !n.ifFalse) return e;
    const a = comparison(n.condition);
    if (!a) return e;
    if (integerConstantValue(a.eq ? n.ifFalse : n.ifTrue, 32) !== BigInt(!a.eq))
      return e;
    const z = comparison(a.eq ? n.ifTrue : n.ifFalse);
    if (
      !z ||
      z.eq !== a.eq ||
      z.index !== a.index ||
      z.offset !== a.offset + 8 ||
      a.offset > 65520
    )
      return e;
    this.count++;
    const m = this.module;
    const get = () => m.local.get(a.index, b.i32);
    // Both original word loads and the vector load access the same mapped
    // page if this guard succeeds. Preserve short circuiting at its boundary.
    const low = m.i32.and(get(), m.i32.const(65535));
    const inPage = m.i32.le_u(low, m.i32.const(65520 - a.offset));
    const bytes = new Uint8Array(16),
      v = new DataView(bytes.buffer);
    v.setBigUint64(0, a.literal, true);
    v.setBigUint64(8, z.literal, true);
    const changed = m.v128.any_true(
      m.v128.xor(m.v128.load(a.offset, 1, get()), m.v128.const(bytes)),
    );
    return m.if(
      inPage,
      a.eq ? m.i32.eqz(changed) : changed,
      m.copyExpression(e),
    );
  }
}
export default class Probe extends Transform {
  afterCompile(m) {
    if (
      !m.hasMemory() ||
      m.getMemoryInfo().shared ||
      m.getFeatures() &
        (b.Features.Memory64 |
          b.Features.MultiMemory |
          b.Features.CustomPageSizes) ||
      !(m.getFeatures() & b.Features.SIMD128)
    )
      return;
    const probe = new Pairs(m);
    probe.run();
    console.error("Fused", probe.count, "consecutive word comparisons");
  }
}
