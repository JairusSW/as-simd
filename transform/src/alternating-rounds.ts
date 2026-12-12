import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

const node = <T extends b.ExpressionInfo>(expr: number, kind: number): T | undefined =>
  expr && b.getExpressionId(expr) === kind ? b.getExpressionInfo(expr) as T : undefined;
const constant = (expr: number) => node<b.ConstInfo>(expr, b.ConstId)?.value;
const local = (expr: number) => node<b.LocalGetInfo>(expr, b.LocalGetId)?.index;

const roundOperations = new Set([
  b.BlockId, b.IfId, b.LocalSetId, b.LocalGetId, b.ConstId, b.UnaryId, b.BinaryId,
  b.SIMDShiftId, b.SIMDShuffleId, b.SIMDTernaryId, b.DropId,
]);

class RoundPhase extends ExpressionRewriter {
  valid = true;
  tests = 0;
  vectors = 0;

  constructor(module: b.Module, private readonly counter: number, private readonly phase: number) {
    super(module);
  }

  copy(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    const kind = b.getExpressionId(expr);
    if (!roundOperations.has(kind) ||
        (kind === b.BlockId && (b.getExpressionInfo(expr) as b.BlockInfo).name) ||
        (kind === b.LocalSetId && (b.getExpressionInfo(expr) as b.LocalSetInfo).index === this.counter))
      this.valid = false;
    if (kind === b.SIMDShuffleId) this.vectors++;
    if (kind === b.BinaryId) {
      const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
      if (op === b.AndInt32 &&
          ((local(left) === this.counter && constant(right) === 1) ||
           (local(right) === this.counter && constant(left) === 1))) {
        this.tests++;
        return this.module.i32.const(this.phase);
      }
    }
    return expr;
  }
}

/** Duplicate register-only rounds so alternating lane shuffles become constant. */
export function pairAlternatingRounds(m: b.Module, expr: number): number {
  const loop = node<b.LoopInfo>(expr, b.LoopId);
  const guard = loop && node<b.IfInfo>(loop.body, b.IfId);
  const range = guard && node<b.BinaryInfo>(guard.condition, b.BinaryId);
  if (!loop || !guard || guard.ifFalse || !range ||
      (range.op !== b.LtSInt32 && range.op !== b.LtUInt32)) return expr;
  const counter = local(range.left);
  const end = constant(range.right);
  if (counter === undefined || typeof end !== "number" || end < 4 || end > 64) return expr;
  const body = node<b.BlockInfo>(guard.ifTrue, b.BlockId);
  if (!body || body.name || body.children.length < 3) return expr;
  const jump = node<b.BreakInfo>(body.children.at(-1)!, b.BreakId);
  const update = node<b.LocalSetInfo>(body.children.at(-2)!, b.LocalSetId);
  const step = update && node<b.BinaryInfo>(update.value, b.BinaryId);
  if (!jump || jump.name !== loop.name || jump.condition || jump.value ||
      update?.index !== counter || update.isTee || step?.op !== b.AddInt32 ||
      local(step.left) !== counter || constant(step.right) !== 1) return expr;

  const work = body.children.slice(0, -2);
  const even = new RoundPhase(m, counter, 0);
  const first = work.map(child => even.copy(child));
  if (!even.valid || !even.tests || even.vectors < 2 || even.expressions > 160) return expr;
  const odd = new RoundPhase(m, counter, 1);
  const second = work.map(child => odd.copy(child));
  const get = () => m.local.get(counter, b.i32);
  const enough = range.op === b.LtSInt32 ? m.i32.lt_s(get(), m.i32.const(end - 1)) :
    m.i32.lt_u(get(), m.i32.const(end - 1));
  const name = loop.name + "-paired-rounds";
  const pair = m.loop(name, m.if(enough, m.block(null, [
    ...first, m.copyExpression(body.children.at(-2)!),
    ...second, m.copyExpression(body.children.at(-2)!),
    m.br(name),
  ])));
  // For an even cutoff, pairs cover every iteration when the initial
  // counter is even. Otherwise an unmatched final round uses the original.
  const startsEven = m.i32.eqz(m.i32.and(get(), m.i32.const(1)));
  if ((end & 1) === 0) return m.if(startsEven, pair, expr);
  return m.block(null, [m.if(startsEven, pair), expr]);
}
