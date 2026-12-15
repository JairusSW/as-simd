import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

type Divisor = { index: number; splat: boolean; f32: boolean };

function divisor(expr: number): Divisor | undefined {
  if (b.getExpressionId(expr) !== b.BinaryId) return;
  const { op, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  const f32 = op === b.DivVecF32x4;
  if (!f32 && op !== b.DivVecF64x2) return;
  const input = b.getExpressionInfo(right);
  if (input.id === b.LocalGetId)
    return { index: (input as b.LocalGetInfo).index, splat: false, f32 };
  if (input.id !== b.UnaryId) return;
  const splat = input as b.UnaryInfo;
  if (splat.op !== (f32 ? b.SplatVecF32x4 : b.SplatVecF64x2)) return;
  if (b.getExpressionId(splat.value) !== b.LocalGetId) return;
  return { index: (b.getExpressionInfo(splat.value) as b.LocalGetInfo).index, splat: true, f32 };
}

class LoopDivisions extends ExpressionRewriter {
  readonly divisors: Divisor[] = [];

  constructor(module: b.Module, private readonly reciprocal?: number, private readonly selected?: Divisor) {
    super(module);
  }

  scan(body: readonly number[]): void {
    for (const expr of body) this.visit(expr);
  }

  copy(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    const input = divisor(expr);
    if (!input) return expr;
    if (!this.selected) {
      this.divisors.push(input);
      return expr;
    }
    if (input.index !== this.selected.index || input.splat !== this.selected.splat ||
        input.f32 !== this.selected.f32) return expr;
    const m = this.module;
    const { left } = b.getExpressionInfo(expr) as b.BinaryInfo;
    const lanes = input.f32 ? m.f32x4 : m.f64x2;
    return lanes.mul(left, m.local.get(this.reciprocal!, b.v128));
  }
}

/** Version a straight-line loop whose divisor is a stable vector or scalar local.
 * The fast loop derives the reciprocal from the bit pattern once per span.
 * Both loops retain the original iteration order and loop-control effects. */
export function specializeRuntimeReciprocal(m: b.Module, func: number, loop: b.LoopInfo,
  header: b.BlockInfo, guard: b.IfInfo, body: readonly number[], counter: number,
  writes: ReadonlyMap<number, number>, fallback: number, schedule: (loop: number) => number,
): number {
  const scan = new LoopDivisions(m);
  scan.scan(body);
  const selected = scan.divisors.find(input => !writes.has(input.index));
  if (!selected) return fallback;
  const { f32, index, splat } = selected;
  const recip = raw._BinaryenFunctionAddVar(func, b.v128);
  const lanes = f32 ? m.f32x4 : m.f64x2;
  const ints = f32 ? m.i32x4 : m.i64x2;
  const mask = (value: bigint) => f32 ? m.i32x4.splat(m.i32.const(Number(value))) : m.i64x2.splat(m.i64.const(value));
  const signBit = f32 ? -0x80000000n : -0x8000000000000000n;
  const one = f32 ? 0x3f800000n : 0x3ff0000000000000n;
  const fraction = f32 ? 0x007fffffn : 0x000fffffffffffffn;
  const bits = () => m.local.get(recip, b.v128);
  const sign = () => m.v128.and(bits(), mask(signBit));
  const magnitude = () => m.v128.andnot(bits(), mask(signBit));
  // An exponent between 1 and twice the bias minus 1 has a normal
  // reciprocal. Require a zero significand field in every lane.
  let initial = m.local.set(recip, m.local.get(index, b.v128));
  let eligible = m.i32.and(m.i32.eqz(m.v128.any_true(m.v128.and(bits(), mask(fraction)))),
    ints.all_true(m.v128.and(ints.gt_s(magnitude(), mask(0n)), ints.lt_s(magnitude(), mask(2n * one)))));
  let inverse = m.v128.or(sign(), ints.sub(mask(2n * one), magnitude()));
  if (splat) {
    const type = f32 ? b.i32 : b.i64;
    const word = f32 ? m.i32 : m.i64;
    const c = (value: bigint) => f32 ? m.i32.const(Number(value)) : m.i64.const(value);
    const slot = raw._BinaryenFunctionAddVar(func, type);
    const input = () => m.local.get(slot, type);
    const abs = () => word.and(input(), c(-signBit - 1n));
    const original = m.local.get(index, f32 ? b.f32 : b.f64);
    initial = m.local.set(slot, word.reinterpret(original));
    eligible = m.i32.and(word.eqz(word.and(input(), c(fraction))),
      word.lt_u(word.sub(abs(), c(1n)), c(2n * one - 1n)));
    const value = word.or(word.and(input(), c(signBit)), word.sub(c(2n * one), abs()));
    inverse = lanes.splat(f32 ? m.f32.reinterpret(value) : m.f64.reinterpret(value));
  }
  const rewrite = new LoopDivisions(m, recip, selected);
  const label = loop.name + "-as-simd-reciprocal";
  const fast = m.loop(label, m.block(null, [
    m.copyExpression(header.children[0]),
    m.if(m.copyExpression(guard.condition), m.block(null, [...body.map(expr => rewrite.copy(expr)), m.br(label)])),
  ]));
  const eligibleSpan = m.if(m.i32.ge_u(m.local.get(counter, b.i32), m.i32.const(32)),
    m.block(null, [initial, eligible], b.i32), m.i32.const(0));
  return m.if(eligibleSpan, m.block(null, [m.local.set(recip, inverse), schedule(fast)]), fallback);
}
