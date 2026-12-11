import b from "assemblyscript/binaryen";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}
const local = (expr: number) => as<b.LocalGetInfo>(expr, b.LocalGetId)?.index;

function zero(expr: number) {
  return as<b.ConstInfo>(expr, b.ConstId)?.value === 0;
}

function invertedLocal(expr: number) {
  const unary = as<b.UnaryInfo>(expr, b.UnaryId);
  return unary?.op === b.EqZInt32 ? local(unary.value) : undefined;
}

function update(expr: number) {
  const write = as<b.LocalSetInfo>(expr, b.LocalSetId);
  const branch = write && !write.isTee ? as<b.IfInfo>(write.value, b.IfId) : undefined;
  if (!write || !branch || branch.type !== b.v128) return;
  return { branch, expr: write.value, index: write.index };
}

/** Return the vector tested by a branch that ORs a saturated difference. */
function carryVector(expr: number, index: number) {
  const merge = as<b.BinaryInfo>(expr, b.BinaryId);
  if (merge?.op !== b.OrVec128 || local(merge.left) !== index) return;
  const subtract = as<b.BinaryInfo>(merge.right, b.BinaryId);
  if (subtract?.op !== b.SubSatUVecI8x16) return;
  const mask = as<b.ConstInfo>(subtract.right, b.ConstId)?.value;
  if (!Array.isArray(mask) || !mask.every(byte => byte >= 127)) return;
  return local(subtract.left);
}

/** A test and its vector capture are evaluated on either arm of this if. */
function asciiFacts(expr: number, facts: Map<number, number>) {
  const test = as<b.BinaryInfo>(expr, b.BinaryId);
  if (test?.op === b.AndInt32) {
    asciiFacts(test.left, facts);
    asciiFacts(test.right, facts);
    return;
  }
  const tee = as<b.LocalSetInfo>(expr, b.LocalSetId);
  const compare = tee?.isTee ? as<b.BinaryInfo>(tee.value, b.BinaryId) : undefined;
  if (compare?.op !== b.NeInt32) return;
  const mask = as<b.UnaryInfo>(zero(compare.right) ? compare.left :
    zero(compare.left) ? compare.right : 0, b.UnaryId);
  if (mask?.op !== b.BitmaskVecI8x16) return;
  const capture = as<b.LocalSetInfo>(mask.value, b.LocalSetId);
  if (capture?.isTee) facts.set(tee!.index, capture.index);
}

class Writes extends ExpressionRewriter {
  readonly counts = new Map<number, number>();
  private complete = true;

  inspect(expr: number): boolean {
    this.counts.clear();
    this.complete = true;
    this.visit(expr);
    return this.complete;
  }

  protected visit(expr: number): number {
    if (!expr || !this.complete) return expr;
    if (!vectorLoopExpressions.has(b.getExpressionId(expr))) {
      this.complete = false;
      return expr;
    }
    return super.visit(expr);
  }

  protected rewrite(expr: number): number {
    const write = as<b.LocalSetInfo>(expr, b.LocalSetId);
    if (write) this.counts.set(write.index, (this.counts.get(write.index) ?? 0) + 1);
    return expr;
  }
}

const raw = b as unknown as {
  _BinaryenBlockSetChildAt(expr: number, index: number, child: number): void;
  _BinaryenIfSetIfFalse(expr: number, otherwise: number): void;
};

/** Apply a deferred carry on the clean arm of the next chunk's validation.
 * The earlier dirty test is redundant when the carry is zero on ASCII. */
export class GuardedTransitions extends ExpressionRewriter {
  rewrites = 0;

  protected rewrite(expr: number): number {
    const block = as<b.BlockInfo>(expr, b.BlockId);
    if (!block || !block.children.some((stmt, i) =>
      i + 1 < block.children.length && update(stmt) && update(block.children[i + 1]))) return expr;
    const children = block.children;
    const writes = new Writes(this.module);
    const facts = new Map<number, number>();
    const incoming = new Map<number, number>();
    for (let i = 0; i < children.length; i++) {
      const stmt = children[i];
      if (i + 1 < children.length) {
        const previous = update(stmt);
        const next = previous && update(children[i + 1]);
        const condition = next && local(next.branch.condition);
        if (previous && next && previous.index === next.index && condition !== undefined &&
            local(next.branch.ifFalse) === next.index) {
          const a = previous.branch.condition;
          const pair = as<b.BinaryInfo>(a, b.BinaryId);
          const dirty = pair?.op === b.AndInt32 ? local(pair.left) : undefined;
          const carryOnTrue = local(previous.branch.ifFalse) === previous.index;
          const carryOnFalse = local(previous.branch.ifTrue) === previous.index;
          const data = carryOnTrue ? carryVector(previous.branch.ifTrue, previous.index) : undefined;
          const zeroCarry = dirty !== undefined && data !== undefined &&
            data !== previous.index && facts.get(dirty) === data &&
            invertedLocal(pair!.right) === condition;
          const carry = zeroCarry || (carryOnTrue && invertedLocal(a) === condition)
            ? previous.branch.ifTrue
            : carryOnFalse && local(a) === condition ? previous.branch.ifFalse : 0;
          // The next guard is evaluated before the moved update. An arbitrary
          // carry on the first branch has to leave that local alone.
          if (carry && (zeroCarry || (writes.inspect(carry) && !writes.counts.has(condition)))) {
            raw._BinaryenIfSetIfFalse(next.expr, carry);
            raw._BinaryenBlockSetChildAt(expr, i, this.module.nop());
            this.rewrites++;
          }
        }
      }

      if (!writes.inspect(stmt)) {
        facts.clear();
        continue;
      }
      for (const [test, vec] of facts)
        if (writes.counts.has(test) || writes.counts.has(vec)) facts.delete(test);
      const gate = as<b.IfInfo>(stmt, b.IfId);
      if (!gate) continue;
      incoming.clear();
      asciiFacts(gate.condition, incoming);
      for (const [test, vec] of incoming)
        if (writes.counts.get(test) === 1 && writes.counts.get(vec) === 1) facts.set(test, vec);
    }
    return expr;
  }
}
