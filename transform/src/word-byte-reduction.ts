import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { integerConstantValue } from "./swar.js";
import { simdTarget } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";

const byteSigns = 0x8080808080808080n;

function flagMask(value: number): boolean {
  const and = binary(value, b.AndInt64);
  if (!and) return false;
  return [and.left, and.right].some(operand => {
    const mask = integerConstantValue(operand, 64);
    return mask !== null && (mask & byteSigns) === mask;
  });
}

function popcountInput(value: number): number | undefined {
  if (b.getExpressionId(value) !== b.UnaryId) return;
  const unary = b.getExpressionInfo(value) as b.UnaryInfo;
  return unary.op === b.PopcntInt64 ? unary.value : undefined;
}

function flagsInSum(value: number): [number, number] | undefined {
  const sum = binary(value, b.AddInt64);
  if (!sum) return;
  const first = popcountInput(sum.left), second = popcountInput(sum.right);
  if (first !== undefined && second !== undefined && flagMask(first) && flagMask(second))
    return [first, second];
  return undefined;
}

/** Replace a pair of byte-flag popcounts after the scan fuser has run. */
export class WordByteReduction extends ExpressionRewriter {
  rewrites = 0;

  protected rewrite(expr: number): number {
    const pair = flagsInSum(expr);
    if (pair) return this.fold(...pair);
    const packed = popcountInput(expr);
    if (packed !== undefined) {
      const or = binary(packed, b.OrInt64);
      if (!or) return expr;
      const shifted = (value: number) => {
        const shift = binary(value, b.ShrUInt64);
        return shift && integerConstantValue(shift.right, 64) === 1n && flagMask(shift.left)
          ? shift.left : undefined;
      };
      const left = shifted(or.left), right = shifted(or.right);
      if (left !== undefined && flagMask(or.right)) return this.fold(left, or.right);
      if (right !== undefined && flagMask(or.left)) return this.fold(or.left, right);
    }
    return expr;
  }

  private fold(first: number, second: number): number {
    const m = this.module;
    // Shift once per operand, in the original evaluation order. There are at
    // most two matches per byte and sixteen in the final prefix sum.
    const lowBits = (value: number) => m.i64.shr_u(value, m.i64.const(7));
    const total = m.i64.add(lowBits(first), lowBits(second));
    this.rewrites++;
    return m.i64.shr_u(m.i64.mul(total, m.i64.const(0x0101010101010101n)), m.i64.const(56));
  }
}

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

const arithmetic = new Set([b.AndInt64, b.OrInt64, b.XorInt64, b.AddInt64, b.SubInt64,
  b.ShlInt64, b.ShrUInt64, b.ShrSInt64]);

function predicateCost(pair: readonly number[], cursor: number, total: number): number | undefined {
  const offsets = new Set<number>();
  let operations = 0;
  function pure(expr: number): boolean {
    const info = b.getExpressionInfo(expr);
    switch (info.id) {
      case b.ConstId: return true;
      case b.LocalGetId: return info.type === b.i64 && (info as b.LocalGetInfo).index !== total;
      case b.LocalSetId: {
        const tee = info as b.LocalSetInfo;
        return tee.isTee && tee.type === b.i64 && pure(tee.value);
      }
      case b.LoadId: {
        const load = info as b.LoadInfo;
        if (load.isAtomic || load.type !== b.i64 || load.bytes !== 8 || local(load.ptr) !== cursor ||
            (load.offset !== 0 && load.offset !== 8) || offsets.has(load.offset)) return false;
        offsets.add(load.offset);
        return true;
      }
      case b.BinaryId: {
        const op = info as b.BinaryInfo;
        operations++;
        return arithmetic.has(op.op) && pure(op.left) && pure(op.right);
      }
      default: return false;
    }
  }
  return pair.every(pure) && offsets.size === 2 ? operations : undefined;
}

/** Recognize the postdecrement loop used by standalone packed classifiers. */
function byteCounterLoop(expr: number) {
  const loop = node<b.LoopInfo>(expr, b.LoopId);
  const body = loop && node<b.BlockInfo>(loop.body, b.BlockId);
  if (!loop || loop.type !== b.none || body?.children.length !== 2) return;
  const [decrement, test] = body.children;
  const count = node<b.LocalSetInfo>(decrement, b.LocalSetId);
  const sub = count && !count.isTee ? binary(count.value, b.SubInt32) : undefined;
  const old = sub && node<b.LocalSetInfo>(sub.left, b.LocalSetId);
  const guard = node<b.IfInfo>(test, b.IfId);
  if (!count || !sub || !constant(sub.right, 1) || !old?.isTee || old.index === count.index ||
      local(old.value) !== count.index || !guard || guard.ifFalse || local(guard.condition) !== old.index) return;
  const scan = node<b.BlockInfo>(guard.ifTrue, b.BlockId);
  if (scan?.children.length !== 3) return;
  const [update, next, jump] = scan.children;
  const back = node<b.BreakInfo>(jump, b.BreakId);
  const total = node<b.LocalSetInfo>(update, b.LocalSetId);
  const cursor = node<b.LocalSetInfo>(next, b.LocalSetId);
  const advance = cursor && !cursor.isTee && binary(cursor.value, b.AddInt32);
  if (!back || back.name !== loop.name || back.value || back.condition || !total || total.isTee ||
      !cursor || !advance || local(advance.left) !== cursor.index || !constant(advance.right, 16) ||
      new Set([total.index, cursor.index, count.index, old.index]).size !== 4) return;
  const add = binary(total.value, b.AddInt32);
  const delta = add && (local(add.left) === total.index ? add.right : local(add.right) === total.index ? add.left : 0);
  if (!delta) return;
  const complement = binary(delta, b.SubInt32);
  const bias = complement && node<b.ConstInfo>(complement.left, b.ConstId);
  if (complement && (!bias || typeof bias.value !== "number")) return;
  const wrap = node<b.UnaryInfo>(complement ? complement.right : delta, b.UnaryId);
  if (wrap?.op !== b.WrapInt64) return;
  const pair = flagsInSum(wrap.value);
  const operations = pair && predicateCost(pair, cursor.index, total.index);
  if (!pair || operations === undefined) return;
  return { label: loop.name, count: count.index, cursor: cursor.index, total: total.index, decrement, next, pair,
    operations, bias: bias ? Number(bias.value) : undefined };
}

type BatchLayout = 1 | 4 | "compact" | "compact2" | "compact4" | "cursor4" | "cursor-compact4";
type ByteBatchSchedule = BatchLayout | "jsc" | "wago" | "wago-compact";

export function byteBatchSchedule(speedBuild: boolean): ByteBatchSchedule | undefined {
  const setting = process.env["AS_SIMD_WORD_BYTE_REDUCTION"];
  if (setting === "batch") return 1;
  if (setting === "batch4") return 4;
  if (setting === "batch-wago") return "wago";
  if (setting === "compact" || setting === "compact2" || setting === "compact4") return setting;
  if (setting === "cursor4" || setting === "cursor-compact4") return setting;
  if (setting !== undefined || !speedBuild || simdTarget() !== "arm64") return undefined;
  const engine = process.env["AS_SIMD_ENGINE"];
  if (engine === "v8") return 4;
  if (engine === "jsc") return "jsc";
  return engine === "wago" ? "wago-compact" : undefined;
}

/** Count in byte fields for 64 blocks, then sum those fields once. */
export class BatchByteCounts extends ExpressionRewriter {
  rewrites = 0;
  private readonly requestedBanks = Number(process.env["AS_SIMD_WORD_BYTE_BANKS"]);

  constructor(module: b.Module, private readonly schedule: ByteBatchSchedule) {
    super(module);
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.LoopId) return expr;
    const loop = byteCounterLoop(expr);
    if (!loop) return expr;
    const layout = this.layout(loop.operations);
    if (layout === undefined) return expr;
    const cursorBound = layout === "cursor4" || layout === "cursor-compact4";
    const compact = typeof layout === "string" && layout !== "cursor4";
    const width = layout === "compact" ? 1 : layout === "compact2" ? 2 : typeof layout === "string" ? 4 : layout;
    const m = this.module;
    const lanes = 64;
    const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
    const slot = (type: number) => raw._BinaryenFunctionAddVar(this.currentFunction, type);
    const end = slot(b.i32);
    // Alternate whole pairs of counters so successive groups of loads
    // can feed independent additions. Keep narrow loops on one pair.
    const interleave = width === 4 && (this.requestedBanks === 2 || this.requestedBanks === 4)
      ? this.requestedBanks : 1;
    const banks = Array.from({ length: interleave }, () => [slot(b.i64), slot(b.i64)]);
    const i = (value: number) => m.i32.const(value);
    const get = (index: number) => m.local.get(index, b.i32);
    const word = (index: number) => m.local.get(index, b.i64);
    const enough = () => m.i32.ge_u(get(loop.count), i(lanes));
    const label = loop.label + "-as-simd-byte-columns";
    const body = label + "-inner";
    const step = (iteration: number) => {
      const pair = banks[iteration % interleave];
      return [
        ...(cursorBound ? [] : [m.copyExpression(loop.decrement)]),
        ...loop.pair.map((value, index) => m.local.set(pair[index], m.i64.add(word(pair[index]),
          m.i64.shr_u(m.copyExpression(value), m.i64.const(7))))),
        m.copyExpression(loop.next),
      ];
    };
    const steps = Array.from({ length: width - 1 }, (_, index) => step(index)).flat();
    const lastStep = step(width - 1);
    const sum = slot(b.i64);
    const alternating = () => m.i64.const(0x00ff00ff00ff00ffn);
    const even = m.i64.and(word(sum), alternating());
    const odd = m.i64.and(m.i64.shr_u(word(sum), m.i64.const(8)), alternating());
    const hits = m.i32.wrap(m.i64.shr_u(m.i64.mul(m.i64.add(even, odd),
      m.i64.const(0x0001000100010001n)), m.i64.const(48)));
    this.rewrites++;
    // Each byte column has two hits per block at most, even when a
    // short compact tail sends all its blocks to the last pair.
    // No partial sum exceeds 128 per column or 1024 across the columns.
    const columns = () => banks.map(([lo, hi]) => m.i64.add(word(lo), word(hi)))
      .reduce((a, d) => m.i64.add(a, d));
    const fold = (length: number) => [
      m.local.set(sum, columns()),
      m.local.set(loop.total, m.i32.add(get(loop.total),
        loop.bias === undefined ? hits : m.i32.sub(m.i32.mul(length, i(loop.bias)), hits))),
      ...(cursorBound ? [m.local.set(loop.count, m.i32.sub(get(loop.count), m.copyExpression(length)))] : []),
    ];
    const clear = banks.flat().map(bank => m.local.set(bank, m.i64.const(0)));
    // Derive the backedge from the advancing address. Arithmetic stays in
    // i32 so crossing the end of a 4 GiB address space wraps like the source.
    const limit = (length: number) => m.local.set(end, cursorBound
      ? m.i32.add(get(loop.cursor), m.i32.shl(length, i(4)))
      : m.i32.sub(get(loop.count), length));
    const repeat = m.br(body, m.i32.ne(get(cursorBound ? loop.cursor : loop.count), get(end)));
    if (compact) {
      const length = slot(b.i32);
      const groupEnd = width === 1 || cursorBound ? undefined : slot(b.i32);
      const first = groupEnd === undefined ? [] : [
        m.local.set(groupEnd, m.i32.add(get(end), i(width))),
      ];
      const leading = width === 1 ? [] : [
        m.if(cursorBound
          ? m.i32.ge_u(m.i32.sub(get(end), get(loop.cursor)), i(width * 16))
          : m.i32.ge_u(get(loop.count), get(groupEnd!)), m.block(null, steps)),
      ];
      // A short final batch uses the same masks and reduction. Its inner
      // loop executes one step whenever fewer than width blocks remain.
      return m.block(null, [
        m.if(get(loop.count), m.loop(label, m.block(null, [
          m.local.set(length, m.select(enough(), i(lanes), get(loop.count))),
          limit(get(length)),
          ...first, ...clear,
          m.loop(body, m.block(null, [...leading, ...lastStep, repeat])),
          ...fold(get(length)),
          m.br(label, get(loop.count)),
        ]))),
        m.copyExpression(loop.decrement),
      ]);
    }
    // Reuse the original loop for the remainder and its final decrement.
    return m.block(null, [
      m.if(enough(), m.loop(label, m.block(null, [
        limit(i(lanes)),
        ...clear,
        m.loop(body, m.block(null, [...steps, ...lastStep, repeat])),
        ...fold(i(lanes)),
        m.br(label, enough()),
      ]))),
      expr,
    ]);
  }

  private layout(operations: number): BatchLayout | undefined {
    if (this.schedule === "jsc") return operations > 40 ? 1 : 4;
    if (this.schedule === "wago") return operations <= 14 ? 4 : undefined;
    if (this.schedule === "wago-compact") {
      // Simple sign predicates benefit from the shorter hot backedge.
      if (operations <= 14) return 4;
      // Avoid expanding a large predicate four times in the compiled body.
      return operations > 40 ? "compact" : "compact4";
    }
    return this.schedule;
  }
}
