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
      case b.LocalGetId: return (info as b.LocalGetInfo).index !== total;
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
  return { label: loop.name, count: count.index, total: total.index, decrement, next, pair,
    operations, bias: bias ? Number(bias.value) : undefined };
}

type ByteBatchSchedule = 1 | 4 | "jsc" | "wago";

export function byteBatchSchedule(speedBuild: boolean): ByteBatchSchedule | undefined {
  const setting = process.env["AS_SIMD_WORD_BYTE_REDUCTION"];
  if (setting === "batch") return 1;
  if (setting === "batch4") return 4;
  if (setting !== undefined || !speedBuild || simdTarget() !== "arm64") return undefined;
  const engine = process.env["AS_SIMD_ENGINE"];
  if (engine === "v8") return 4;
  return engine === "jsc" || engine === "wago" ? engine : undefined;
}

/** Count in byte fields for 64 blocks, then sum those fields once. */
export class BatchByteCounts extends ExpressionRewriter {
  rewrites = 0;

  constructor(module: b.Module, private readonly schedule: ByteBatchSchedule) {
    super(module);
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.LoopId) return expr;
    const loop = byteCounterLoop(expr);
    if (!loop) return expr;
    // Wago gains from unrolling simple sign predicates. JavaScriptCore
    // keeps the smaller loop for larger predicates.
    if (this.schedule === "wago" && loop.operations > 14) return expr;
    const width = this.schedule === "jsc" ? (loop.operations > 40 ? 1 : 4) :
      this.schedule === "wago" ? 4 : this.schedule;
    const m = this.module;
    const lanes = 64;
    const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
    const slot = (type: number) => raw._BinaryenFunctionAddVar(this.currentFunction, type);
    const end = slot(b.i32);
    const banks = [slot(b.i64), slot(b.i64)];
    const i = (value: number) => m.i32.const(value);
    const get = (index: number) => m.local.get(index, b.i32);
    const word = (index: number) => m.local.get(index, b.i64);
    const enough = () => m.i32.ge_u(get(loop.count), i(lanes));
    const label = loop.label + "-as-simd-byte-columns";
    const body = label + "-inner";
    const steps = Array.from({ length: width }, () => [
      m.copyExpression(loop.decrement),
      ...loop.pair.map((value, index) => m.local.set(banks[index], m.i64.add(word(banks[index]),
        m.i64.shr_u(m.copyExpression(value), m.i64.const(7))))),
      m.copyExpression(loop.next),
    ]).flat();
    const sum = slot(b.i64);
    const alternating = () => m.i64.const(0x00ff00ff00ff00ffn);
    const even = m.i64.and(word(sum), alternating());
    const odd = m.i64.and(m.i64.shr_u(word(sum), m.i64.const(8)), alternating());
    const hits = m.i32.wrap(m.i64.shr_u(m.i64.mul(m.i64.add(even, odd),
      m.i64.const(0x0001000100010001n)), m.i64.const(48)));
    const result = loop.bias === undefined ? hits : m.i32.sub(i(lanes * loop.bias), hits);
    this.rewrites++;
    // Each bank accumulates at most 64 per byte. Adding the banks keeps
    // every column at most 128, and the final halfword sum at most 1024.
    // Reuse the original loop for the remainder and its final decrement.
    return m.block(null, [
      m.if(enough(), m.loop(label, m.block(null, [
        m.local.set(end, m.i32.sub(get(loop.count), i(lanes))),
        ...banks.map(bank => m.local.set(bank, m.i64.const(0))),
        m.loop(body, m.block(null, [...steps, m.br(body, m.i32.ne(get(loop.count), get(end)))])),
        m.local.set(sum, m.i64.add(word(banks[0]), word(banks[1]))),
        m.local.set(loop.total, m.i32.add(get(loop.total), result)),
        m.br(label, enough()),
      ]))),
      expr,
    ]);
  }
}
