import b from "assemblyscript/binaryen";
import { binary, constant, load, local } from "./byte-loop.js";
import { ExpressionRewriter } from "./visitor.js";

export type RangePrefixMode = "word" | "peel";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

function literal(expr: number): number | undefined {
  const value = as<b.ConstInfo>(expr, b.ConstId)?.value;
  return typeof value === "number" ? value : undefined;
}

function maskHalfword(expr: number): number | undefined {
  const mask = binary(expr, b.AndInt32);
  return mask && constant(mask.right, 65535) ? mask.left : undefined;
}

function increment(expr: number, isTee: boolean) {
  const write = as<b.LocalSetInfo>(expr, b.LocalSetId);
  if (!write || write.isTee !== isTee) return;
  const add = binary(write.value, b.AddInt32);
  const base = add && local(add.left);
  if (add && base !== undefined && constant(add.right, 2)) return { cursor: write.index, base };
  return;
}

function rangeExit(expr: number, label: string) {
  const exit = as<b.BreakInfo>(expr, b.BreakId);
  if (!exit || exit.name !== label || exit.value || !exit.condition) return;
  const negated = as<b.UnaryInfo>(exit.condition, b.UnaryId);
  const outside = binary(exit.condition, b.GtUInt32) ??
    (negated?.op === b.EqZInt32 ? binary(negated.value, b.LeUInt32) : undefined);
  const bias = outside && binary(maskHalfword(outside.left) ?? outside.left, b.SubInt32);
  const low = bias && literal(bias.right);
  const span = outside && literal(outside.right);
  const code = bias && as<b.LocalSetInfo>(bias.left, b.LocalSetId);
  const index = code?.isTee ? code.index : bias && local(bias.left);
  // The packed test accepts the same interval whether the original
  // subtraction used i32 or wrapped to 16 bits.
  if (index === undefined || low === undefined || span === undefined ||
      low < 0 || span < 0 || span > 15 || low + span > 65535) return;
  return { low, span, index, value: code?.isTee ? code.value : undefined };
}

function shape(block: b.BlockInfo) {
  if (!block.name || block.type !== b.none || block.children.length < 4) return;
  const [first, second, third, fourth, fifth] = block.children;
  const prefix = [first, second, third].map(expr => rangeExit(expr, block.name));
  const [a, next, c] = prefix;
  if (!a || !next || !c) return;
  const sameRange = (other: ReturnType<typeof rangeExit>) =>
    other && other.index === a.index && other.low === a.low && other.span === a.span;
  if (!sameRange(next) || !sameRange(c)) return;
  const firstRead = a.value && load(a.value, 2);
  const secondRead = next.value && load(next.value, 2);
  const firstStep = firstRead && increment(firstRead.ptr, true);
  const secondStep = secondRead && increment(secondRead.ptr, true);
  if ((a.value && !firstStep) || !secondStep || secondStep.cursor === a.index) return;
  const { cursor, base } = firstStep || secondStep;
  const peel = a.value === undefined;
  if (peel && base !== cursor) return;
  const advances = (expr: number, isTee: boolean) => {
    const step = increment(expr, isTee);
    return step?.cursor === cursor && step.base === cursor;
  };
  if (secondStep.cursor !== cursor || secondStep.base !== cursor) return;

  if (!c.value) return;
  const read3 = load(c.value, 2);
  if (read3) {
    const d = rangeExit(fourth, block.name);
    const read4 = d?.value && load(d.value, 2);
    if (!sameRange(d) || !read4 || !advances(read3.ptr, true) ||
        !advances(read4.ptr, true)) return;
    return { cursor, base, peel, code: a.index, low: a.low, span: a.span, length: 4, pair: undefined };
  }
  // A 32-bit read can capture the two final units before the third check.
  // Preserve the pair local on every path that would perform that read.
  const pair = as<b.LocalSetInfo>(maskHalfword(c.value) ?? 0, b.LocalSetId);
  const d = fifth && rangeExit(fifth, block.name);
  const high = d && d.value && binary(d.value, b.ShrUInt32);
  const wide = pair?.isTee && load(pair.value, 4);
  if (!wide || !pair || pair.index === cursor || pair.index === a.index ||
      !advances(wide.ptr, true) || !advances(fourth, false) ||
      !d || !sameRange(d) || !high || local(high.left) !== pair.index || !constant(high.right, 16)) return;
  return { cursor, base, peel, code: a.index, low: a.low, span: a.span, length: 5, pair: pair.index };
}

const repeat = (value: number) => BigInt(value) * 0x0001000100010001n;

class RangePrefixes extends ExpressionRewriter {
  rewrites = 0;

  constructor(module: b.Module, private readonly mode: RangePrefixMode) {
    super(module);
  }

  protected rewrite(expr: number): number {
    const block = as<b.BlockInfo>(expr, b.BlockId);
    const plan = block && shape(block);
    if (!block || !plan) return expr;

    const m = this.module;
    const { cursor, base, code, low, span, length, pair } = plan;
    const peel = plan.peel || this.mode === "peel";
    const lastShift = peel ? 32 : 48;
    const pairShift = lastShift - 16;
    const word = raw._BinaryenFunctionAddVar(this.currentFunction, b.i64);
    const bad = raw._BinaryenFunctionAddVar(this.currentFunction, b.i64);
    const shift = raw._BinaryenFunctionAddVar(this.currentFunction, b.i64);
    const ptr = () => m.local.get(peel ? cursor : base, b.i32);
    const get = (index: number) => m.local.get(index, b.i64);
    const subtraction = m.i64.sub(m.local.tee(word, m.i64.load(2, 1, ptr()), b.i64), m.i64.const(repeat(low)));
    // A valid unit emits neither borrow nor carry. Bits from an invalid
    // unit can affect only later units. In peel mode ignore the fourth
    // halfword, which lies beyond the three remaining checked units.
    const marked = m.i64.or(
      m.local.tee(bad, subtraction, b.i64),
      m.i64.add(get(bad), m.i64.const(repeat(15 - span))),
    );
    const mask = peel ? 0x0000fff0fff0fff0n : 0xfff0fff0fff0fff0n;
    const missed = [
      m.local.set(shift, m.i64.and(m.i64.ctz(get(bad)), m.i64.const(48n))),
      m.local.set(cursor, m.i32.add(m.i32.add(ptr(), m.i32.const(2)),
        m.i32.wrap(m.i64.shr_u(get(shift), m.i64.const(3n))))),
    ];
    const savePair = pair === undefined ? undefined :
      () => m.local.set(pair, m.i32.wrap(m.i64.shr_u(get(word), m.i64.const(BigInt(pairShift)))));
    if (savePair) missed.push(m.if(m.i64.ge_u(get(shift), m.i64.const(BigInt(pairShift))), savePair()));
    missed.push(
      m.local.set(code, m.i32.and(m.i32.wrap(m.i64.shr_u(get(word), get(shift))), m.i32.const(65535))),
      m.br(block.name),
    );
    const fast = [
      m.local.set(bad, m.i64.and(marked, m.i64.const(BigInt.asIntN(64, mask)))),
      m.if(m.i64.ne(get(bad), m.i64.const(0)), m.block(null, missed)),
      m.local.set(cursor, m.i32.add(ptr(), m.i32.const(2 + lastShift / 8))),
      m.local.set(code, m.i32.and(m.i32.wrap(m.i64.shr_u(get(word), m.i64.const(BigInt(lastShift)))),
        m.i32.const(65535))),
    ];
    if (savePair) fast.push(savePair());
    // If the first original load is mapped, the rest of the complete page
    // is mapped too. A failing first load still traps before the word is used.
    const guard = m.i32.le_u(m.i32.and(ptr(), m.i32.const(65535)), m.i32.const(65536 - 10));
    const peeled = peel ? 1 : 0;
    const scheduled = m.if(guard, m.block(null, fast), m.block(null, block.children.slice(peeled, length)));
    this.rewrites++;
    return m.block(block.name, [
      ...block.children.slice(0, peeled), scheduled, ...block.children.slice(length),
    ]);
  }
}

export function packShortRangePrefixes(module: b.Module, mode: RangePrefixMode): number {
  const features = module.getFeatures();
  if (features & (b.Features.Atomics | b.Features.Memory64 | b.Features.MultiMemory |
    b.Features.SharedEverything | b.Features.CustomPageSizes) ||
    !module.hasMemory() || module.getMemoryInfo().shared) return 0;
  const pass = new RangePrefixes(module, mode);
  pass.run();
  return pass.rewrites;
}
