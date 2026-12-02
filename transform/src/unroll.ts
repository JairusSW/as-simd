import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
import { bulkVectorMemory } from "./bulk-memory.js";
import { ExpressionRewriter } from "./visitor.js";

// Copy only bounded, straight-line vector bodies. In particular neither loop
// control local may be observable inside the body.
function canCopy(
  expr: number,
  count: number,
  saved: number,
  budget: {
    nodes: number;
    packed: boolean;
    loads: number;
    stores: number;
    writes: Map<number, number>;
  },
): boolean {
  if (--budget.nodes < 0) return false;
  const n = b.getExpressionInfo(expr);
  if (n.type === b.v128) budget.packed = true;
  const child = (x: number) => canCopy(x, count, saved, budget);
  switch (n.id) {
    case b.BlockId:
      // Byte-set synthesis may wrap saved inputs and their mask in a block.
      return (
        process.env["AS_SIMD_TARGET"] === "x64" &&
        n.type !== b.none &&
        (n as b.BlockInfo).children.every(child)
      );
    case b.DropId:
      return (
        process.env["AS_SIMD_TARGET"] === "x64" &&
        child((n as b.DropInfo).value)
      );
    case b.ConstId: {
      if (n.type === b.i64) {
        // Recognize repeated byte masks used in packed integer arithmetic.
        const value = integerConstantValue(expr, 64)!;
        const byte = value & 255n;
        if (
          byte !== 0n &&
          byte !== 255n &&
          value === byte * 0x0101010101010101n
        )
          budget.packed = true;
      }
      return true;
    }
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
    case b.SIMDExtractId: {
      const node = n as b.SIMDExtractInfo;
      return child(node.vec);
    }
    case b.SIMDReplaceId: {
      const node = n as b.SIMDReplaceInfo;
      return child(node.vec) && child(node.value);
    }
    case b.SIMDShiftId: {
      const node = n as b.SIMDShiftInfo;
      return child(node.vec) && child(node.shift);
    }
    case b.SIMDTernaryId: {
      const node = n as b.SIMDTernaryInfo;
      return child(node.a) && child(node.b) && child(node.c);
    }
    case b.SIMDLoadId: {
      const node = n as b.SIMDLoadInfo;
      budget.loads++;
      return child(node.ptr);
    }
    case b.SIMDLoadStoreLaneId: {
      const node = n as b.SIMDLoadStoreLaneInfo;
      if (node.type === b.none) budget.stores++;
      else budget.loads++;
      return child(node.ptr) && child(node.vec);
    }
    case b.LoadId:
      if (n.type === b.v128) budget.loads++;
      return child((n as b.LoadInfo).ptr);
    case b.StoreId: {
      const store = n as b.StoreInfo;
      if (store.bytes === 16) budget.stores++;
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

export class VectorLoopUnroller {
  constructor(private readonly module: b.Module) {}

  rewrite(expr: number): number {
    const loop = node<b.LoopInfo>(expr, b.LoopId);
    if (!loop || loop.type !== b.none) return expr;
    const header = node<b.BlockInfo>(loop.body, b.BlockId);
    const guard = node<b.IfInfo>(header?.children[1] || loop.body, b.IfId);
    if (!guard || guard.ifFalse) return expr;
    let counterIndex = -1,
      savedIndex = -1;
    let range: b.BinaryInfo | undefined;
    if (header) {
      if (header.children.length !== 2) return expr;
      const counter = node<b.LocalSetInfo>(header.children[0], b.LocalSetId);
      if (!counter || counter.isTee) return expr;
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
        node<b.LocalGetInfo>(guard.condition, b.LocalGetId)?.index !==
          saved.index
      )
        return expr;
      counterIndex = counter.index;
      savedIndex = saved.index;
    } else {
      range = node<b.BinaryInfo>(guard.condition, b.BinaryId);
      if (
        !range ||
        ![b.LtSInt32, b.LtUInt32, b.LeSInt32, b.LeUInt32].includes(range.op)
      )
        return expr;
    }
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
      packed: false,
      loads: 0,
      stores: 0,
      writes: new Map<number, number>(),
    };
    if (
      !body.every((x) => canCopy(x, counterIndex, savedIndex, budget)) ||
      !budget.packed
    )
      return expr;

    // ARM64 throughput regressed when a wider loop fed several input
    // streams into a vector store. Keep the smaller loop for portable builds.
    if (
      process.env["AS_SIMD_TARGET"] !== "x64" &&
      budget.stores &&
      budget.loads >= 2
    )
      return expr;
    const requested = Number(process.env["AS_SIMD_UNROLL_FACTOR"] ?? 4);
    const factor = [2, 4, 8, 16].includes(requested) ? requested : 4;
    const m = this.module;
    const getCount = () => m.local.get(counterIndex, b.i32);
    let enough = () => m.i32.ge_u(getCount(), m.i32.const(factor));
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
    if (range) {
      const { left, right, op } = range;
      const induction = node<b.LocalGetInfo>(left, b.LocalGetId);
      const bound = node<b.LocalGetInfo>(right, b.LocalGetId);
      if (
        !induction ||
        (bound
          ? budget.writes.has(bound.index)
          : !node<b.ConstInfo>(right, b.ConstId))
      )
        return expr;
      const step = strides.get(induction.index);
      if (!step || step < 0 || step > Math.floor(0x7fffffff / factor))
        return expr;
      const inclusive = op === b.LeSInt32 || op === b.LeUInt32;
      // Once start <= end, the unsigned distance is exact even when the
      // signed interval crosses zero. Adding a lookahead to start could wrap.
      enough = () => {
        const distance = m.i32.sub(
          m.copyExpression(right),
          m.copyExpression(left),
        );
        const lookahead = m.i32.const((factor - 1) * step);
        return m.i32.and(
          m.copyExpression(guard.condition),
          inclusive
            ? m.i32.ge_u(distance, lookahead)
            : m.i32.gt_u(distance, lookahead),
        );
      };
    }
    const bulk =
      process.env["AS_SIMD_BULK_MEMORY"] !== "0"
        ? bulkVectorMemory(m, body, strides, counterIndex, range)
        : 0;
    for (let i = 0; i < factor; i++) {
      const offsets = new InductionOffsets(m, strides, i);
      for (const x of body)
        copies.push(i && strides.size ? offsets.copy(x) : m.copyExpression(x));
    }
    for (const [index, stride] of strides)
      copies.push(
        m.local.set(
          index,
          m.i32.add(m.local.get(index, b.i32), m.i32.const(stride * factor)),
        ),
      );
    if (!range)
      copies.push(
        m.local.set(counterIndex, m.i32.sub(getCount(), m.i32.const(factor))),
      );
    copies.push(m.br(label, enough()));
    // Execute the original header on exit, including its final post-decrement.
    return m.block(null, [
      ...(bulk ? [bulk] : []),
      m.if(enough(), m.loop(label, m.block(null, copies))),
      expr,
    ]);
  }
}
