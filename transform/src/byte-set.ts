import { simdTarget } from "./target.js";
import { commonBytePredicates } from "./loop-constants.js";
import b from "assemblyscript/binaryen";

import { integerSplat } from "./integer-splat.js";
import { byteThresholdTable } from "./byte-threshold-table.js";
import { classifyByteRange, classifyFoldedRanges, classifyRotatedByteSet } from "./byte-range.js";

export const compareByte = new Map<number, (a: number, b: number) => boolean>([
  [b.EqVecI8x16, (a, b) => a === b],
  [b.NeVecI8x16, (a, b) => a !== b],
  [b.GeSVecI8x16, (a, b) => (a ^ 128) >= (b ^ 128)],
  [b.LeSVecI8x16, (a, b) => (a ^ 128) <= (b ^ 128)],
  [b.GtSVecI8x16, (a, b) => (a ^ 128) > (b ^ 128)],
  [b.LtSVecI8x16, (a, b) => (a ^ 128) < (b ^ 128)],
  [b.GeUVecI8x16, (a, b) => a >= b],
  [b.LeUVecI8x16, (a, b) => a <= b],
  [b.GtUVecI8x16, (a, b) => a > b],
  [b.LtUVecI8x16, (a, b) => a < b],
]);

const projectByte = new Map<number, (a: number, b: number) => number>([
  [b.AndVec128, (a, b) => a & b], [b.OrVec128, (a, b) => a | b],
  [b.XorVec128, (a, b) => a ^ b], [b.AndNotVec128, (a, b) => a & ~b],
  [b.AddVecI8x16, (a, b) => a + b], [b.SubVecI8x16, (a, b) => a - b],
]);
const byteIdentity = Uint8Array.from({ length: 256 }, (_, i) => i);
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

function operandWithConstant(
  expr: number,
  op: number,
  constant: number,
): number {
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (n.id !== b.BinaryId || n.op !== op) return 0;
  for (const [value, other] of [
    [n.right, n.left],
    [n.left, n.right],
  ]) {
    const literal = b.getExpressionInfo(value) as b.ConstInfo;
    if (literal.id === b.ConstId && literal.value === constant) return other;
  }
  return 0;
}

function complementedMask(expr: number): number {
  const low = operandWithConstant(expr, b.AndInt32, 65535);
  return low
    ? operandWithConstant(low, b.XorInt32, -1)
    : operandWithConstant(expr, b.XorInt32, 65535);
}

/** Compile unions and intersections of byte comparisons into nibble lookups. */
export class ByteSetRewriter {
  private readonly rotated = process.env["AS_SIMD_ROTATED_BYTE_SETS"];
  private readonly clamped = process.env["AS_SIMD_CLAMPED_BYTE_SETS"] === "1";
  private readonly project: "off" | "ranges" | "full";
  constructor(
    private readonly module: b.Module,
    private readonly compactRotated = false,
    projectedDefault: "off" | "ranges" | "full" = "off",
  ) {
    const setting = process.env["AS_SIMD_PROJECT_BYTE_SETS"];
    this.project = setting === undefined ? projectedDefault :
      setting === "1" ? "full" : setting === "ranges" ? "ranges" : "off";
  }

  rewrite(expr: number, func?: number): number {
    if (expr && b.getExpressionId(expr) === b.BinaryId) {
      const root = b.getExpressionInfo(expr) as b.BinaryInfo;
      if (
        [b.OrInt32, b.AndInt32, b.XorInt32, b.OrVec128, b.AndVec128].includes(
          root.op,
        )
      ) {
        const table = this.compileSet(root, expr, false, func) ||
          (this.project !== "off" && this.compileSet(root, expr, true, func));
        if (table) return table;
      }
    }
    return expr;
  }

  private compileSet(root: b.BinaryInfo, expr: number, projected: boolean, func?: number): number {
    let budget = 80;
    const aliases = new Set<number>();
    const operands: number[] = [];
    const projections = projected ? new Map<number, Uint8Array>() : undefined;
    let raw = -1;
    let comparisons = 0;
    let transforms = 0;
    let assignments = 0;
    let rawBounds = 0;
    const project = (input: number): Uint8Array | undefined => {
      if (--budget < 0) return;
      const node = b.getExpressionInfo(input);
      if (node.id === b.LocalGetId) {
        const index = (node as b.LocalGetInfo).index;
        const bound = projections!.get(index);
        if (bound) return bound;
        if (raw >= 0) return;
        raw = index;
        projections!.set(index, byteIdentity);
        return byteIdentity;
      }
      if (node.id === b.LocalSetId) {
        const tee = node as b.LocalSetInfo;
        if (!tee.isTee) return;
        let value = project(tee.value);
        if (!value && raw < 0 && b.getExpressionId(tee.value) === b.LoadId) {
          raw = tee.index;
          value = byteIdentity;
        }
        if (!value || (tee.index === raw && value !== byteIdentity)) return;
        projections!.set(tee.index, value);
        assignments++;
        return value;
      }
      if (node.id === b.UnaryId && (node as b.UnaryInfo).op === b.NotVec128) {
        transforms++;
        return project((node as b.UnaryInfo).value)?.map(byte => ~byte);
      }
      if (node.id === b.SIMDShiftId) {
        const shift = node as b.SIMDShiftInfo;
        const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
        if (count.id !== b.ConstId || typeof count.value !== "number") return;
        const amount = count.value & 7;
        if (shift.op === b.ShlVecI8x16 || shift.op === b.ShrUVecI8x16 || shift.op === b.ShrSVecI8x16) {
          transforms++;
          return project(shift.vec)?.map(byte => shift.op === b.ShlVecI8x16 ? byte << amount :
            shift.op === b.ShrUVecI8x16 ? byte >>> amount : (byte << 24 >> 24) >> amount);
        }
      }
      if (node.id !== b.BinaryId) return;
      const { op, left, right } = node as b.BinaryInfo;
      const operation = projectByte.get(op);
      if (!operation) return;
      const rhs = integerSplat(this.module, right, 8);
      const constant = rhs ?? integerSplat(this.module, left, 8);
      if (constant === undefined) return;
      transforms++;
      return project(rhs === undefined ? right : left)?.map(byte =>
        rhs === undefined ? operation(constant, byte) : operation(byte, constant));
    };
    const parse = (x: number): boolean[] | undefined => {
      if (--budget < 0) return;
      const node = b.getExpressionInfo(x);
      if (node.id === b.UnaryId) {
        const mask = node as b.UnaryInfo;
        return mask.op === b.BitmaskVecI8x16 ? parse(mask.value) : undefined;
      }
      if (node.id !== b.BinaryId) return;
      const p = node as b.BinaryInfo;
      const intersect = p.op === b.AndInt32 || p.op === b.AndVec128;
      if (intersect || p.op === b.OrInt32 || p.op === b.OrVec128) {
        const a = parse(p.left);
        if (!a) return;
        const c = parse(p.right);
        return c && a.map((v, i) => (intersect ? v && c[i] : v || c[i]));
      }
      const predicate = compareByte.get(p.op);
      if (!predicate) return;
      if (projected) {
        const rhs = integerSplat(this.module, p.right, 8);
        const constant = rhs ?? integerSplat(this.module, p.left, 8);
        if (constant === undefined) return;
        const input = rhs === undefined ? p.right : p.left;
        const before = assignments;
        const from = project(input);
        if (!from) return;
        // Keep the original order of loads and local definitions.
        if (assignments !== before) operands.push(input);
        if (from === byteIdentity && p.op !== b.EqVecI8x16 && p.op !== b.NeVecI8x16) rawBounds++;
        comparisons++;
        return Array.from(from, byte => rhs === undefined ? predicate(constant, byte) : predicate(byte, constant));
      }
      const k = integerSplat(this.module, p.right, 8);
      if (!predicate || k === undefined) return;
      let input = p.left;
      const defined: number[] = [];
      let v = b.getExpressionInfo(input);
      while (v.id === b.LocalSetId && (v as b.LocalSetInfo).isTee) {
        defined.push((v as b.LocalSetInfo).index);
        input = (v as b.LocalSetInfo).value;
        v = b.getExpressionInfo(input);
      }
      if (
        comparisons &&
        (v.id !== b.LocalGetId || !aliases.has((v as b.LocalGetInfo).index))
      )
        return;
      if (v.id === b.LocalGetId) aliases.add((v as b.LocalGetInfo).index);
      for (const i of defined) aliases.add(i);
      if (defined.length) operands.push(p.left);
      comparisons++;
      return Array.from({ length: 256 }, (_, i) => predicate(i, k));
    };
    const inverse =
      root.type === b.i32 &&
      (simdTarget() === "x64" || commonBytePredicates()) &&
      process.env["AS_SIMD_COMPLEMENT_MASKS"] !== "0"
        ? complementedMask(expr)
        : 0;
    const original = parse(inverse || expr);
    const set = inverse ? original?.map((on) => !on) : original;
    if (!set || comparisons < 2 || (projected ? raw < 0 || !transforms : !aliases.size)) return 0;
    const m = this.module;
    const get = () => m.local.get(projected ? raw : aliases.values().next().value!, b.v128);
    const low = () => m.v128.and(get(), m.v128.const(Array(16).fill(15)));
    const table = Array.from({ length: 16 }, (_, i) => (i + 1) & 15);
    const members = set.flatMap((v, i) => (v ? [i] : []));
    let classified = 0;
    if (inverse) {
      // Walk the signed-byte order: a single transition needs one signed
      // comparison and avoids complementing the extracted bits in GP registers.
      const start = set[128];
      let edge = 1;
      while (edge < 256 && set[(edge + 128) & 255] === start) edge++;
      let end = edge;
      while (end < 256 && set[(end + 128) & 255] !== start) end++;
      if (edge < 256 && end === 256) {
        const threshold = m.v128.const(Array(16).fill((edge + 128) & 255));
        classified = start
          ? m.i8x16.lt_s(get(), threshold)
          : m.i8x16.ge_s(get(), threshold);
      }
    }
    if (!classified) classified = classifyByteRange(m, set, get, projected && simdTarget() === "arm64");
    const cost = comparisons + transforms;
    if (!classified && cost >= 3 && func !== undefined && this.clamped &&
        (!projected || this.project === "full"))
      classified = classifyClampedByteSet(m, func, set, get);
    if (!classified && cost >= 4 && (this.rotated === "1" ||
        this.rotated === undefined && this.compactRotated && members.length <= 5))
      classified = classifyRotatedByteSet(m, members, get);
    if (
      !classified &&
      cost >= 4 &&
      // When a source range already fits one comparison, folding its
      // neighbors can merely replace one bias or mask with another.
      (!projected || this.project === "full" || rawBounds >= 2) &&
      (projected || (commonBytePredicates() &&
        (simdTarget() !== "arm64" || process.env["AS_SIMD_FOLDED_RANGES"] === "1"))) &&
      process.env["AS_SIMD_FOLDED_RANGES"] !== "0"
    )
      classified = classifyFoldedRanges(m, set, get);
    if (!classified && projected && this.project === "ranges") return 0;
    if (!classified && cost < 3) return 0;
    if (
      !classified &&
      new Set(members.map((i) => i & 15)).size === members.length
    ) {
      for (const i of members) table[i & 15] = i;
      classified = m.i8x16.eq(
        get(),
        m.i8x16.swizzle(m.v128.const(table), low()),
      );
    } else if (
      !classified &&
      cost >= 4 &&
      (simdTarget() === "x64" || commonBytePredicates()) &&
      process.env["AS_SIMD_ROW_THRESHOLDS"] !== "0"
    ) {
      classified = byteThresholdTable(m, set, get, root.type !== b.v128);
    }
    if (
      !classified &&
      (cost >= 4 ||
        process.env["AS_SIMD_SPARSE_KEYS"] === "aggressive") &&
      members.length <= 16 &&
      (simdTarget() === "x64" || commonBytePredicates()) &&
      process.env["AS_SIMD_SPARSE_KEYS"] !== "0"
    ) {
      classified = sparseByteTable(m, members, get);
    }
    if (!classified) {
      const rows = Array.from({ length: 16 }, (_, i) =>
        set
          .slice(i * 16, i * 16 + 16)
          .reduce((bits, on, j) => bits | (Number(on) << j), 0),
      );
      const unique = [...new Set(rows.filter(Boolean))];
      if (unique.length > 8 || cost < 5) return 0;
      const hi = rows.map((row) => (row ? 1 << unique.indexOf(row) : 0));
      const lo = Array.from({ length: 16 }, (_, i) =>
        unique.reduce((bits, row, j) => bits | (((row >> i) & 1) << j), 0),
      );
      const flags = m.v128.and(
        m.i8x16.swizzle(m.v128.const(lo), low()),
        m.i8x16.swizzle(m.v128.const(hi), m.i8x16.shr_u(get(), m.i32.const(4))),
      );
      classified = m.i8x16.ne(flags, m.v128.const(Array(16).fill(0)));
    }
    const result =
      root.type === b.v128 ? classified : m.i8x16.bitmask(classified);
    return operands.length
      ? m.block(null, [...operands.map((x) => m.drop(x)), result], root.type)
      : result;
  }
}

/** Collapse a complete interval at either end of unsigned or signed byte order.
 * The clamped interval and the remaining sparse values share one exact lookup. */
function classifyClampedByteSet(m: b.Module, func: number, set: readonly boolean[], get: () => number): number {
  for (const sign of [0, 128]) {
    for (const descending of [false, true]) {
      const first = sign ^ (descending ? 255 : 0);
      const byte = (rank: number) => rank ^ first;
      let run = 0;
      while (run < 256 && set[byte(run)]) ++run;
      if (run < 3 || run === 256) continue;
      const bound = byte(run - 1);
      const keys = Array.from({ length: 16 }, (_, index) => (index + 1) & 15);
      let occupied = 1 << (bound & 15);
      keys[bound & 15] = bound;
      let rank = run;
      for (; rank < 256; ++rank) {
        const value = byte(rank);
        if (!set[value]) continue;
        const index = value & 15;
        if (occupied & (1 << index)) break;
        keys[index] = value;
        occupied |= 1 << index;
      }
      if (rank !== 256) continue;
      const slot = raw._BinaryenFunctionAddVar(func, b.v128);
      const limit = m.v128.const(Array(16).fill(bound));
      const clamp = descending
        ? (sign ? m.i8x16.min_s(get(), limit) : m.i8x16.min_u(get(), limit))
        : (sign ? m.i8x16.max_s(get(), limit) : m.i8x16.max_u(get(), limit));
      const index = m.v128.and(m.local.get(slot, b.v128), m.v128.const(Array(16).fill(15)));
      return m.i8x16.eq(m.local.tee(slot, clamp, b.v128), m.i8x16.swizzle(m.v128.const(keys), index));
    }
  }
  return 0;
}

/** Choose a collision-free four-bit key for a sparse byte set. A final
 * comparison with the original byte rejects all nonmembers sharing a key. */
function sparseByteTable(
  m: b.Module,
  members: number[],
  get: () => number,
): number {
  for (const fold of [false, true]) {
    for (let shift = 1; shift <= 4; shift++) {
      const key = (x: number) => ((x >> shift) ^ (fold ? x : 0)) & 15;
      if (new Set(members.map(key)).size !== members.length) continue;
      // Empty slots must contain a byte that can never index that slot.
      const keys: number[] = Array(16).fill(0);
      keys[0] = fold ? 1 << shift : 255;
      for (const byte of members) keys[key(byte)] = byte;
      let indices = m.i16x8.shr_u(get(), m.i32.const(shift));
      if (fold) indices = m.v128.xor(get(), indices);
      // Up to four bits may cross the byte boundary in the halfword shift.
      indices = m.v128.and(indices, m.v128.const(Array(16).fill(15)));
      return m.i8x16.eq(get(), m.i8x16.swizzle(m.v128.const(keys), indices));
    }
  }
  return 0;
}
