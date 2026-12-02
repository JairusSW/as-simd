import b from "binaryen";
import { ExpressionRewriter } from "./visitor.js";

// Copy only bounded, straight-line vector bodies. In particular neither loop
// control local may be observable inside the body.
function canCopy(
  expr: number,
  count: number,
  saved: number,
  budget: { nodes: number; vector: boolean; writes: Map<number, number> },
): boolean {
  if (--budget.nodes < 0) return false;
  const n = b.getExpressionInfo(expr);
  if (n.type === b.v128) budget.vector = true;
  const child = (x: number) => canCopy(x, count, saved, budget);
  switch (n.id) {
    case b.ConstId:
      return true;
    case b.LocalGetId:
    case b.LocalSetId: {
      const local = n as b.LocalSetInfo;
      if (n.id === b.LocalSetId)
        budget.writes.set(
          local.index,
          (budget.writes.get(local.index) ?? 0) + 1,
        );
      return (
        local.index !== count &&
        local.index !== saved &&
        (n.id === b.LocalGetId || child(local.value))
      );
    }
    case b.UnaryId:
      return child((n as b.UnaryInfo).value);
    case b.BinaryId:
    case b.SIMDShuffleId: {
      const pair = n as b.BinaryInfo;
      return child(pair.left) && child(pair.right);
    }
    case b.LoadId:
      return child((n as b.LoadInfo).ptr);
    case b.StoreId: {
      const store = n as b.StoreInfo;
      return child(store.ptr) && child(store.value);
    }
    default:
      return false;
  }
}

function node<T extends b.ExpressionInfo>(
  expr: number,
  id: number,
): T | undefined {
  return expr && b.getExpressionId(expr) === id
    ? (b.getExpressionInfo(expr) as T)
    : undefined;
}

class InductionOffsets extends ExpressionRewriter {
  constructor(
    module: b.Module,
    private readonly strides: Map<number, number>,
    private readonly iteration: number,
  ) {
    super(module);
  }

  copy(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    const local = node<b.LocalGetInfo>(expr, b.LocalGetId);
    const stride = local && this.strides.get(local.index);
    return stride
      ? this.module.i32.add(
          expr,
          this.module.i32.const(stride * this.iteration),
        )
      : expr;
  }
}

export class VectorLoopUnroller extends ExpressionRewriter {
  protected rewrite(expr: number): number {
    const loop = node<b.LoopInfo>(expr, b.LoopId);
    if (!loop || loop.type !== b.none) return expr;
    const header = node<b.BlockInfo>(loop.body, b.BlockId);
    if (header?.children.length !== 2) return expr;
    const counter = node<b.LocalSetInfo>(header.children[0], b.LocalSetId);
    const guard = node<b.IfInfo>(header.children[1], b.IfId);
    if (!counter || counter.isTee || !guard || guard.ifFalse) return expr;
    const dec = node<b.BinaryInfo>(counter.value, b.BinaryId);
    if (
      dec?.op !== b.SubInt32 ||
      node<b.ConstInfo>(dec.right, b.ConstId)?.value !== 1
    )
      return expr;
    const saved = node<b.LocalSetInfo>(dec.left, b.LocalSetId);
    if (
      !saved?.isTee ||
      saved.index === counter.index ||
      node<b.LocalGetInfo>(saved.value, b.LocalGetId)?.index !==
        counter.index ||
      node<b.LocalGetInfo>(guard.condition, b.LocalGetId)?.index !== saved.index
    )
      return expr;
    const work = node<b.BlockInfo>(guard.ifTrue, b.BlockId);
    if (!work?.children.length) return expr;
    const jump = node<b.BreakInfo>(
      work.children[work.children.length - 1],
      b.BreakId,
    );
    if (!jump || jump.name !== loop.name || jump.condition || jump.value)
      return expr;
    const body = work.children.slice(0, -1);
    const budget = {
      nodes: 128,
      vector: false,
      writes: new Map<number, number>(),
    };
    if (
      !body.every((x) => canCopy(x, counter.index, saved.index, budget)) ||
      !budget.vector
    )
      return expr;

    const m = this.module;
    const getCount = () => m.local.get(counter.index, b.i32);
    const enough = () => m.i32.ge_u(getCount(), m.i32.const(4));
    const label = loop.name + "-as-simd-bulk";
    const copies = [];
    const strides = new Map<number, number>();
    while (body.length) {
      const set = node<b.LocalSetInfo>(body[body.length - 1], b.LocalSetId);
      if (!set || budget.writes.get(set.index) !== 1) break;
      const add = node<b.BinaryInfo>(set.value, b.BinaryId);
      if (
        add?.op !== b.AddInt32 ||
        node<b.LocalGetInfo>(add.left, b.LocalGetId)?.index !== set.index
      )
        break;
      const step = node<b.ConstInfo>(add.right, b.ConstId)?.value;
      if (typeof step !== "number") break;
      strides.set(set.index, step);
      body.pop();
    }
    for (let i = 0; i < 4; i++) {
      const offsets = new InductionOffsets(m, strides, i);
      for (const x of body)
        copies.push(i && strides.size ? offsets.copy(x) : m.copyExpression(x));
    }
    for (const [index, stride] of strides)
      copies.push(
        m.local.set(
          index,
          m.i32.add(m.local.get(index, b.i32), m.i32.const(stride * 4)),
        ),
      );
    copies.push(
      m.local.set(counter.index, m.i32.sub(getCount(), m.i32.const(4))),
      m.br(label, enough()),
    );
    // Execute the original header on exit, including its final post-decrement.
    return m.block(null, [
      m.if(enough(), m.loop(label, m.block(null, copies))),
      expr,
    ]);
  }
}
