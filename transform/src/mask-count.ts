import b from "assemblyscript/binaryen";

import { packedPredicate } from "./packed-predicate.js";

export function countedSigns(expr: number, op = b.BitmaskVecI16x8): number {
  const count = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (count.id !== b.UnaryId || count.op !== b.PopcntInt32) return 0;
  const mask = b.getExpressionInfo(count.value) as b.UnaryInfo;
  return mask.id === b.UnaryId && mask.op === op
    ? mask.value
    : 0;
}

type WideSignSchedule = "shuffle" | "narrow" | "swar";
const wideSignPresets = new Map<string, WideSignSchedule>([
  ["v8", "shuffle"],
  ["jsc", "swar"],
  ["wago", "narrow"],
]);

export function wideSignSchedule(engine = ""): WideSignSchedule | undefined {
  const value = process.env["AS_SIMD_WIDE_SIGN_COUNTS"] ?? wideSignPresets.get(engine);
  return value === "shuffle" || value === "narrow" || value === "swar" ? value : undefined;
}

const highHalfwords = [2, 3, 6, 7, 10, 11, 14, 15, 18, 19, 22, 23, 26, 27, 30, 31];
const highBytes = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31];
const wordSignBytes = [3, 7, 11, 15, 19, 23, 27, 31, 0, 0, 0, 0, 0, 0, 0, 0];

/** Reduce four word sign counts to one vector-to-scalar mask extraction. */
export function fuseWideSignCounts(m: b.Module, expr: number, schedule: WideSignSchedule): number {
  const sum = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (sum.op !== b.AddInt32) return expr;
  const vectors: number[] = [];
  let accumulator = 0;
  // Visit in evaluation order. The only non-count operand can be a leading
  // accumulator, so none of the vector expressions move across effects.
  function collect(value: number, depth: number): boolean {
    if (depth > 4 || vectors.length === 4) return false;
    const vector = countedSigns(value, b.BitmaskVecI32x4);
    if (vector) {
      vectors.push(vector);
      return true;
    }
    const node = b.getExpressionInfo(value) as b.BinaryInfo;
    if (node.id === b.BinaryId && node.op === b.AddInt32)
      return collect(node.left, depth + 1) && collect(node.right, depth + 1);
    if (accumulator || vectors.length) return false;
    accumulator = value;
    return true;
  }
  if (!collect(expr, 0) || vectors.length !== 4) return expr;
  const [a, c, d, e] = vectors;
  const total = schedule === "swar"
    ? countPackedWords(m, a, c, d, e)
    : countPackedVector(m, a, c, d, e, schedule);
  return accumulator ? m.i32.add(accumulator, total) : total;
}

function countPackedWords(m: b.Module, a: number, c: number, d: number, e: number): number {
  const word = (left: number, right: number) =>
    m.i64x2.extract_lane(m.i8x16.shuffle(left, right, wordSignBytes), 0);
  const low = m.i64.and(word(a, c), m.i64.const(0x8080808080808080n));
  // Put the signs of the second pair below the first pair's signs so
  // one GP word can hold all sixteen signs without overlap.
  const high = m.i64.and(m.i64.shr_u(word(d, e), m.i64.const(1)), m.i64.const(0x4040404040404040n));
  return m.i32.wrap(m.i64.popcnt(m.i64.or(low, high)));
}

function countPackedVector(m: b.Module, a: number, c: number, d: number, e: number,
  schedule: "shuffle" | "narrow"): number {
  const pair = (left: number, right: number) => schedule === "shuffle"
    ? m.i8x16.shuffle(left, right, highHalfwords)
    : m.i16x8.narrow_i32x4_s(left, right);
  const low = pair(a, c), high = pair(d, e);
  const signs = schedule === "shuffle"
    ? m.i8x16.shuffle(low, high, highBytes)
    : m.i8x16.narrow_i16x8_s(low, high);
  return m.i32.popcnt(m.i8x16.bitmask(signs));
}

/** Signed saturation preserves every sign bit. Concatenating two narrowed
 * vectors lets the GP side count sixteen lanes with a single popcount. */
export function fuseMaskCounts(m: b.Module, expr: number, func = 0): number {
  const sum = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (sum.op !== b.AddInt32) return expr;
  const right = countedSigns(sum.right);
  if (!right) return expr;
  let left = countedSigns(sum.left),
    accumulator = 0;
  if (!left) {
    const partial = b.getExpressionInfo(sum.left) as b.BinaryInfo;
    if (partial.id !== b.BinaryId || partial.op !== b.AddInt32) return expr;
    left = countedSigns(partial.right);
    if (!left) return expr;
    accumulator = partial.left;
  }
  const shared =
    process.env["AS_SIMD_PACK_PREDICATES"] !== "0" &&
    packedPredicate(m, func, left, right);
  const packed = shared || m.i8x16.narrow_i16x8_s(left, right);
  const count = m.i32.popcnt(m.i8x16.bitmask(packed));
  return accumulator ? m.i32.add(accumulator, count) : count;
}
