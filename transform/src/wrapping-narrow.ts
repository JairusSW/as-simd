import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

type Width = 8 | 16;
type Pair = (lo: number, hi: number) => number;

function pureAddress(expr: number, remaining = 12): boolean {
  if (!remaining) return false;
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (n.id === b.LocalGetId || n.id === b.ConstId) return true;
  return (
    n.id === b.BinaryId &&
    (n.op === b.AddInt32 ||
      n.op === b.SubInt32 ||
      n.op === b.MulInt32 ||
      n.op === b.ShlInt32) &&
    pureAddress(n.left, remaining - 1) &&
    pureAddress(n.right, remaining - 1)
  );
}

/** An unsigned narrowing after an explicit lane mask is truncation. Move
 * wrapping operations below that truncation and pair the two widened halves. */
export function fuseWrappingNarrow(m: b.Module, expr: number): number {
  const narrow = b.getExpressionInfo(expr) as b.BinaryInfo;
  let bits: Width;
  if (narrow.op === b.NarrowUVecI32x4ToVecI16x8) bits = 16;
  else if (narrow.op === b.NarrowUVecI16x8ToVecI8x16) bits = 8;
  else return expr;

  const wideBits = bits === 8 ? 16 : 32;
  const mask = (1 << bits) - 1;
  const masked = (value: number): b.BinaryInfo | undefined => {
    const n = b.getExpressionInfo(value) as b.BinaryInfo;
    return n.id === b.BinaryId && n.op === b.AndVec128 ? n : undefined;
  };
  const low = masked(narrow.left),
    high = masked(narrow.right);
  if (!low || !high) return expr;
  let loMask = low.right,
    hiMask = high.right;
  let left = low.left,
    right = high.left;
  const untee = (value: number) => {
    const n = b.getExpressionInfo(value) as b.LocalSetInfo;
    return n.id === b.LocalSetId && n.isTee ? n : undefined;
  };
  if (integerSplat(m, untee(loMask)?.value ?? loMask, wideBits) !== mask)
    [left, loMask] = [loMask, left];
  const maskTee = untee(loMask);
  if (integerSplat(m, maskTee?.value ?? loMask, wideBits) !== mask) return expr;
  // With a tee, the mask must follow evaluation of the low half and the
  // high half must read that exact assignment.
  if (maskTee && left !== low.left) return expr;
  const highMask = (v: number) => {
    if (!maskTee) return integerSplat(m, v, wideBits) === mask;
    const get = b.getExpressionInfo(v) as b.LocalGetInfo;
    return get.id === b.LocalGetId && get.index === maskTee.index;
  };
  if (!highMask(hiMask)) [right, hiMask] = [hiMask, right];
  if (!highMask(hiMask)) return expr;

  const seen = new Set<number>();
  const small = bits === 8 ? m.i8x16 : m.i16x8;
  const merges = new Map<number, Pair>([
    [bits === 8 ? b.AddVecI16x8 : b.AddVecI32x4, small.add],
    [bits === 8 ? b.SubVecI16x8 : b.SubVecI32x4, small.sub],
    [b.AndVec128, m.v128.and],
    [b.OrVec128, m.v128.or],
    [b.XorVec128, m.v128.xor],
  ]);
  if (bits === 16) merges.set(b.MulVecI32x4, m.i16x8.mul);
  const lowExtends =
    bits === 8
      ? [b.ExtendLowSVecI8x16ToVecI16x8, b.ExtendLowUVecI8x16ToVecI16x8]
      : [b.ExtendLowSVecI16x8ToVecI32x4, b.ExtendLowUVecI16x8ToVecI32x4];
  const highExtends =
    bits === 8
      ? [b.ExtendHighSVecI8x16ToVecI16x8, b.ExtendHighUVecI8x16ToVecI16x8]
      : [b.ExtendHighSVecI16x8ToVecI32x4, b.ExtendHighUVecI16x8ToVecI32x4];

  const reuse = (first: number, second: number) => {
    const lo = b.getExpressionInfo(first) as b.LocalSetInfo;
    const hi = b.getExpressionInfo(second) as b.LocalGetInfo;
    if (
      hi.id !== b.LocalGetId ||
      lo.index !== hi.index ||
      hi.index === maskTee?.index
    )
      return 0;
    if (lo.id === b.LocalSetId && lo.isTee && !seen.has(lo.index)) {
      // A load with a pure address leaves all previously observed locals alone.
      const load = b.getExpressionInfo(lo.value) as b.LoadInfo;
      if (
        load.id !== b.LoadId ||
        load.type !== b.v128 ||
        load.isAtomic ||
        !pureAddress(load.ptr)
      )
        return 0;
    } else if (lo.id !== b.LocalGetId) return 0;
    seen.add(hi.index);
    return first;
  };
  const lowBytes = (expr: number): number[] | undefined => {
    const value = b.getExpressionInfo(expr) as b.ConstInfo;
    if (value.id === b.ConstId && Array.isArray(value.value))
      return value.value.filter((_, i) => i % (wideBits / 8) < bits / 8);
    const splat = integerSplat(m, expr, wideBits);
    if (splat === undefined) return;
    return Array.from(
      { length: 8 },
      (_, i) => (splat >>> (8 * (i % (bits / 8)))) & 255,
    );
  };
  let budget = 48;
  function merge(low: number, high: number): number {
    if (--budget < 0) return 0;
    const constant = untee(low);
    if (
      constant &&
      !seen.has(constant.index) &&
      constant.index !== maskTee?.index
    ) {
      const get = b.getExpressionInfo(high) as b.LocalGetInfo;
      if (get.id === b.LocalGetId && get.index === constant.index) {
        const bytes = lowBytes(constant.value);
        if (bytes) {
          seen.add(constant.index);
          return m.block(
            null,
            [m.drop(low), m.v128.const([...bytes, ...bytes])],
            b.v128,
          );
        }
      }
    }
    const aBytes = lowBytes(low);
    const cBytes = aBytes && lowBytes(high);
    if (aBytes && cBytes) return m.v128.const([...aBytes, ...cBytes]);
    const lo = b.getExpressionInfo(low) as b.BinaryInfo;
    const hi = b.getExpressionInfo(high) as b.BinaryInfo;
    if (lo.id !== hi.id) return 0;
    if (
      lo.id === b.UnaryId &&
      lowExtends.includes(lo.op) &&
      highExtends.includes(hi.op)
    ) {
      return reuse(
        (lo as unknown as b.UnaryInfo).value,
        (hi as unknown as b.UnaryInfo).value,
      );
    }
    if (lo.id !== b.BinaryId) return 0;
    if (
      bits === 16 &&
      (lo.op === b.ExtMulLowSVecI32x4 || lo.op === b.ExtMulLowUVecI32x4) &&
      (hi.op === b.ExtMulHighSVecI32x4 || hi.op === b.ExtMulHighUVecI32x4)
    ) {
      const a = reuse(lo.left, hi.left);
      const c = a && reuse(lo.right, hi.right);
      return c ? m.i16x8.mul(a, c) : 0;
    }
    const emit = lo.op === hi.op && merges.get(lo.op);
    if (!emit) return 0;
    const a = merge(lo.left, hi.left);
    const c = a && merge(lo.right, hi.right);
    return c ? emit(a, c) : 0;
  }
  const merged = merge(left, right);
  if (!merged) return expr;
  if (!maskTee) return merged;
  const preserve = m.block(
    null,
    [m.drop(loMask), m.v128.const(Array(16).fill(255))],
    b.v128,
  );
  return m.v128.and(merged, preserve);
}
