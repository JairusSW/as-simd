import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { simpleNibbleLookup } from "./nibble-lookup-pattern.js";
import { preserves } from "./vector-reduction.js";

export function literalByteVector(m: b.Module, expr: number): number[] | undefined {
  let value = b.getExpressionInfo(expr);
  if (value.id === b.GlobalGetId) {
    const global = b.getGlobalInfo(
      m.getGlobal((value as b.GlobalGetInfo).name),
    );
    if (global.mutable || !global.init) return;
    value = b.getExpressionInfo(global.init);
  }
  if (value.id !== b.ConstId) {
    const splat = integerSplat(m, expr, 8);
    return splat === undefined ? undefined : [splat];
  }
  const bytes = (value as b.ConstInfo).value;
  return Array.isArray(bytes) ? bytes : undefined;
}

const literal = literalByteVector;

// A strict swizzle selects one byte from its input or produces zero.
// Compose the maps before other rules can change an inner swizzle to relaxed.
export function composeSwizzles(m: b.Module, expr: number): number {
  let current = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (
    current.op !== b.SwizzleVecI8x16 ||
    b.getExpressionId(current.left) !== b.BinaryId ||
    (b.getExpressionInfo(current.left) as b.BinaryInfo).op !== b.SwizzleVecI8x16
  )
    return 0;
  let mask: number[] | undefined;
  let depth = 0;
  while (current.id === b.BinaryId && current.op === b.SwizzleVecI8x16) {
    const bytes = literal(m, current.right);
    if (!bytes) break;
    const indices: number[] = mask ?? Array.from({ length: 16 }, (_, i) => i);
    mask = indices.map((i) => (i < 16 ? bytes[i % bytes.length] : 255));
    depth++;
    expr = current.left;
    current = b.getExpressionInfo(expr) as b.BinaryInfo;
  }
  if (depth < 2 || !mask) return 0;
  if (mask.every((value, i) => value === i)) return expr;
  if (process.env["AS_SIMD_PERMUTATIONS"] !== "shuffle")
    return m.i8x16.swizzle(expr, m.v128.const(mask));
  return m.i8x16.shuffle(
    expr,
    m.v128.const(new Array(16).fill(0)),
    mask.map((i) => Math.min(i, 16)),
  );
}

const unsignedShiftWidths = new Map([
  [b.ShrUVecI8x16, 8], [b.ShrUVecI16x8, 16],
  [b.ShrUVecI32x4, 32], [b.ShrUVecI64x2, 64],
]);
const signedShiftWidths = new Map([
  [b.ShrSVecI8x16, 8], [b.ShrSVecI16x8, 16],
  [b.ShrSVecI32x4, 32], [b.ShrSVecI64x2, 64],
]);

// Relaxed swizzles agree with strict swizzles for indices 0..15 and
// 128..255. The latter select zero on every conforming implementation.
function safeIndices(m: b.Module, expr: number, signed: boolean): boolean {
  const n = b.getExpressionInfo(expr);
  if (n.id === b.SIMDShiftId) {
    const shift = n as b.SIMDShiftInfo;
    const amount = b.getExpressionInfo(shift.shift) as b.ConstInfo;
    if (amount.id !== b.ConstId || typeof amount.value !== "number")
      return false;
    const unsigned = unsignedShiftWidths.get(shift.op);
    if (unsigned !== undefined) return (amount.value & (unsigned - 1)) >= unsigned - 4;
    // Wider lanes leave only a small index in the low byte. The other
    // bytes are zero or sign extension, both safe for relaxed swizzle.
    const width = signed ? signedShiftWidths.get(shift.op) : undefined;
    return width !== undefined && (amount.value & (width - 1)) >= width - 5;
  }
  if (process.env["AS_SIMD_BOUNDED_SWIZZLES"] === "shift") return false;
  if (n.id === b.BinaryId) {
    const op = n as b.BinaryInfo;
    if (op.op === b.AndVec128 || op.op === b.MinUVecI8x16 ||
        (signed && (op.op === b.OrVec128 || op.op === b.MinSVecI8x16 || op.op === b.MaxUVecI8x16))) {
      for (const operand of [op.left, op.right]) {
        const bytes = literal(m, operand);
        if (!bytes) continue;
        if (
          op.op === b.AndVec128 &&
          bytes.every((x) => (x & (signed ? 0x70 : 0xf0)) === 0)
        )
          return true;
        if (op.op === b.OrVec128 && bytes.every((x) => (x & 0x80) !== 0))
          return true;
        if (op.op === b.MinUVecI8x16 && bytes.every(x => x < 16)) return true;
        if (op.op === b.MaxUVecI8x16 && bytes.every(x => x >= 128)) return true;
        if (op.op === b.MinSVecI8x16 && bytes.every(x => x < 16 || x >= 128)) return true;
      }
    }
  }
  if (!signed) return false;
  return literal(m, expr)?.every((x) => x < 16 || x >= 128) ?? false;
}

const byteComparisons = new Set([
  b.EqVecI8x16, b.NeVecI8x16, b.LtSVecI8x16, b.LtUVecI8x16, b.LeSVecI8x16, b.LeUVecI8x16,
  b.GtSVecI8x16, b.GtUVecI8x16, b.GeSVecI8x16, b.GeUVecI8x16,
]);
const highNibbles = 0xffff;
const unambiguousNibbles = 0xff01;

// For byte routing, the low four bits can be arbitrary. Track the
// possible high nibbles across every lane, including correlation between
// the zeroing bit and the other three high bits.
function composedIndices(m: b.Module, expr: number, signed: boolean): boolean {
  let budget = 24;
  function nibbles(expr: number): number {
    if (--budget < 0) return highNibbles;
    const bytes = literal(m, expr);
    if (bytes) return bytes.reduce((set, byte) => set | (1 << ((byte & 255) >>> 4)), 0);
    if (safeIndices(m, expr, false)) return 1;
    if (safeIndices(m, expr, true)) return unambiguousNibbles;
    const info = b.getExpressionInfo(expr);
    if (info.id === b.LocalSetId) {
      const write = info as b.LocalSetInfo;
      return write.isTee ? nibbles(write.value) : highNibbles;
    }
    if (info.id === b.UnaryId) {
      const { op, value } = info as b.UnaryInfo;
      if (op !== b.NotVec128) return highNibbles;
      const input = nibbles(value);
      let result = 0;
      for (let i = 0; i < 16; i++) if (input & (1 << i)) result |= 1 << (i ^ 15);
      return result;
    }
    if (info.id === b.SIMDShuffleId) {
      const { left, right, mask } = info as b.SIMDShuffleInfo;
      return (mask.some(lane => lane < 16) ? nibbles(left) : 0) |
        (mask.some(lane => lane >= 16) ? nibbles(right) : 0);
    }
    if (info.id === b.SIMDTernaryId) {
      const { op, a, b: right, c } = info as b.SIMDTernaryInfo;
      if (op !== b.BitselectVec128) return highNibbles;
      const choices = nibbles(a) | nibbles(right);
      const mask = b.getExpressionInfo(c) as b.BinaryInfo;
      if (mask.id === b.BinaryId && byteComparisons.has(mask.op)) return choices;
      // An arbitrary blend of 0 and 8 still has no middle bits. Blends
      // of two tagged operands always retain their shared zeroing bit.
      if ((choices & ~0x0101) === 0) return choices;
      if ((choices & 0xff) === 0) return 0xff00;
      return highNibbles;
    }
    if (info.id !== b.BinaryId) return highNibbles;
    const { op, left, right } = info as b.BinaryInfo;
    if (byteComparisons.has(op)) return 0x8001;
    if (op === b.MinSVecI8x16 || op === b.MinUVecI8x16 || op === b.MaxSVecI8x16 || op === b.MaxUVecI8x16)
      return nibbles(left) | nibbles(right);
    if (op !== b.AndVec128 && op !== b.AndNotVec128 && op !== b.OrVec128 && op !== b.XorVec128)
      return highNibbles;
    const a = nibbles(left), c = nibbles(right);
    if (a === highNibbles && c === highNibbles) return highNibbles;
    let result = 0;
    for (let i = 0; i < 16; i++) {
      if ((a & (1 << i)) === 0) continue;
      for (let j = 0; j < 16; j++) {
        if ((c & (1 << j)) === 0) continue;
        const nibble = op === b.AndVec128 ? i & j : op === b.AndNotVec128 ? i & ~j :
          op === b.OrVec128 ? i | j : i ^ j;
        result |= 1 << nibble;
      }
    }
    return result;
  }
  return (nibbles(expr) & ~(signed ? unambiguousNibbles : 1)) === 0;
}

function nibbleLookup(m: b.Module, expr: number) {
  const swizzle = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (swizzle.id !== b.BinaryId || swizzle.op !== b.SwizzleVecI8x16) return;
  const bytes = literal(m, swizzle.left);
  const pattern = bytes && simpleNibbleLookup(bytes);
  if (pattern) return { pattern, index: swizzle.right };
  return undefined;
}

function popcountInput(m: b.Module, index: number): { input: number; high: boolean } | undefined {
  let input = index;
  const mask = b.getExpressionInfo(input) as b.BinaryInfo;
  let masked = false;
  if (mask.id === b.BinaryId && mask.op === b.AndVec128) {
    if (literal(m, mask.right)?.every(x => x === 15)) input = mask.left;
    else if (literal(m, mask.left)?.every(x => x === 15)) input = mask.right;
    masked = input !== index;
  }
  const shift = b.getExpressionInfo(input) as b.SIMDShiftInfo;
  if (shift.id === b.SIMDShiftId) {
    const unsigned = unsignedShiftWidths.get(shift.op);
    const width = unsigned ?? signedShiftWidths.get(shift.op);
    const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
    // Wider or signed shifts need the mask to discard bits from neighboring
    // bytes and signed extension. Every byte's own upper nibble is retained.
    if (width && count.id === b.ConstId && typeof count.value === "number" &&
        (count.value & (width - 1)) === 4 && (masked || unsigned === 8))
      return { input: shift.vec, high: true };
  }
  return masked ? { input, high: false } : undefined;
}

/** Replace two table lookups over opposite nibbles of one captured vector. */
export function foldNibblePopcount(m: b.Module, expr: number): number {
  const sum = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (sum.id !== b.BinaryId || sum.op !== b.AddVecI8x16) return expr;
  const lhs = b.getExpressionInfo(sum.left) as b.BinaryInfo;
  const rhs = b.getExpressionInfo(sum.right) as b.BinaryInfo;
  if (lhs.id !== b.BinaryId || rhs.id !== b.BinaryId ||
      lhs.op !== b.SwizzleVecI8x16 || rhs.op !== b.SwizzleVecI8x16) return expr;
  const left = popcountInput(m, lhs.right), right = popcountInput(m, rhs.right);
  if (!left || !right || left.high === right.high) return expr;
  const tableWrite = b.getExpressionInfo(lhs.left) as b.LocalSetInfo;
  const tableRead = b.getExpressionInfo(rhs.left) as b.LocalGetInfo;
  const savedTable = tableWrite.id === b.LocalSetId && tableWrite.isTee && tableRead.id === b.LocalGetId &&
    tableWrite.index === tableRead.index;
  const firstTable = literal(m, savedTable ? tableWrite.value : lhs.left);
  if (!firstTable || simpleNibbleLookup(firstTable)?.kind !== "popcount") return expr;
  if (savedTable) {
    if (!preserves(left.input, rhs.left)) return expr;
  } else {
    const secondTable = literal(m, rhs.left);
    if (!secondTable || simpleNibbleLookup(secondTable)?.kind !== "popcount") return expr;
  }
  const first = b.getExpressionInfo(left.input);
  const second = b.getExpressionInfo(right.input) as b.LocalGetInfo;
  // Keep the first evaluation (including a possible tee and trapping load).
  // Loading from the same pointer twice is insufficient in shared memory.
  if (second.id !== b.LocalGetId ||
      !(first.id === b.LocalGetId && (first as b.LocalGetInfo).index === second.index ||
        first.id === b.LocalSetId && (first as b.LocalSetInfo).isTee && (first as b.LocalSetInfo).index === second.index))
    return expr;
  const value = m.i8x16.popcnt(left.input);
  // Preserve the original table local for any use after the sum.
  return savedTable ? m.block(null, [m.drop(lhs.left), value], b.v128) : value;
}

export function lowerNibbleLookup(m: b.Module, func: number, expr: number, ramps: boolean): number {
  const lookup = nibbleLookup(m, expr);
  if (!lookup || !safeIndices(m, lookup.index, false)) return expr;
  const { index, pattern } = lookup;
  if (pattern.kind === "popcount") return m.i8x16.popcnt(index);
  const { bias, threshold, bump } = pattern;
  if (!bump) return bias ? m.i8x16.add(index, m.i8x16.splat(m.i32.const(bias))) : index;
  if (!ramps) return expr;
  const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
  const local = raw._BinaryenFunctionAddVar(func, b.v128);
  const value = m.local.tee(local, index, b.v128);
  const base = bias ? m.i8x16.add(value, m.i8x16.splat(m.i32.const(bias))) : value;
  const upper = m.i8x16.ge_u(m.local.get(local, b.v128), m.i8x16.splat(m.i32.const(threshold)));
  return m.i8x16.add(base, m.v128.and(upper, m.i8x16.splat(m.i32.const(bump))));
}

export function boundedSwizzle(m: b.Module, expr: number, composed = process.env["AS_SIMD_COMPOSED_SWIZZLES"] === "1"): number {
  const swizzle = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (swizzle.op !== b.SwizzleVecI8x16) return expr;
  const signed = process.env["AS_SIMD_SIGNED_SWIZZLES"] !== "0";
  if (!safeIndices(m, swizzle.right, signed) &&
      (!composed || process.env["AS_SIMD_BOUNDED_SWIZZLES"] === "shift" ||
       !composedIndices(m, swizzle.right, signed))) return expr;
  const raw = b as unknown as {
    _BinaryenBinary(
      module: number,
      op: number,
      left: number,
      right: number,
    ): number;
  };
  return raw._BinaryenBinary(
    m.ptr,
    b.RelaxedSwizzleVecI8x16,
    swizzle.left,
    swizzle.right,
  );
}
