import b from "assemblyscript/binaryen";
import {
  integerAffine,
  type AffineStage,
  type AffineWidth,
} from "./integer-affine.js";
import { integerConstantValue } from "./swar.js";
import { immutableConstantInput } from "./integer-splat.js";
import type { IntegerProductFactoring } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";

const families = [
  [
    8,
    b.AddVecI8x16,
    b.SubVecI8x16,
    undefined,
    b.NegVecI8x16,
    b.ShlVecI8x16,
    b.SplatVecI8x16,
  ],
  [
    16,
    b.AddVecI16x8,
    b.SubVecI16x8,
    b.MulVecI16x8,
    b.NegVecI16x8,
    b.ShlVecI16x8,
    b.SplatVecI16x8,
  ],
  [
    32,
    b.AddVecI32x4,
    b.SubVecI32x4,
    b.MulVecI32x4,
    b.NegVecI32x4,
    b.ShlVecI32x4,
    b.SplatVecI32x4,
  ],
  [
    64,
    b.AddVecI64x2,
    b.SubVecI64x2,
    b.MulVecI64x2,
    b.NegVecI64x2,
    b.ShlVecI64x2,
    b.SplatVecI64x2,
  ],
] as const;

const operations = new Map<number, (typeof families)[number]>(
  families.flatMap((family) =>
    family
      .slice(1, 6)
      .filter((op) => op !== undefined)
      .map((op) => [op!, family] as const),
  ),
);
const repeat = (width: AffineWidth, value: bigint): bigint[] =>
  Array(128 / width).fill(value);

function literal(
  m: b.Module,
  expr: number,
  width: AffineWidth,
  splat: b.Operations,
): bigint[] | undefined {
  const info = b.getExpressionInfo(immutableConstantInput(m, expr));
  if (info.id === b.ConstId && info.type === b.v128) {
    const bytes = (info as b.ConstInfo).value as number[];
    const stride = width / 8;
    const lanes: bigint[] = [];
    for (let offset = 0; offset < bytes.length; offset += stride) {
      let value = 0n;
      for (let byte = stride - 1; byte >= 0; byte--) {
        value = (value << 8n) | BigInt(bytes[offset + byte] & 255);
      }
      lanes.push(value);
    }
    return lanes;
  }
  if (info.id === b.UnaryId && (info as b.UnaryInfo).op === splat) {
    const constant = integerConstantValue(
      immutableConstantInput(m, (info as b.UnaryInfo).value),
      width === 64 ? 64 : 32,
    );
    if (constant !== null) return repeat(width, constant);
  }
  return undefined;
}

function stage(m: b.Module, expr: number): AffineStage<number> | undefined {
  const id = b.getExpressionId(expr);
  if (id !== b.BinaryId && id !== b.UnaryId && id !== b.SIMDShiftId) return;
  const info = b.getExpressionInfo(expr) as
    b.BinaryInfo | b.UnaryInfo | b.SIMDShiftInfo;
  const family = operations.get(info.op);
  if (!family) return;
  const [width, add, sub, mul, neg, shl, splat] = family;
  // Binaryen reuses opcode numbers across expression kinds.
  if (id === b.UnaryId) {
    if (info.op !== neg) return;
    return {
      input: (info as b.UnaryInfo).value,
      width,
      op: "rsub",
      constants: repeat(width, 0n),
    };
  }
  if (id === b.SIMDShiftId) {
    if (info.op !== shl) return;
    const { vec, shift } = info as b.SIMDShiftInfo;
    const bits = integerConstantValue(immutableConstantInput(m, shift), 32);
    if (bits !== null) {
      const factor = 1n << (bits & BigInt(width - 1));
      return {
        input: vec,
        width,
        op: "shift",
        constants: repeat(width, factor),
      };
    }
    return;
  }
  if (info.op !== add && info.op !== sub && info.op !== mul) return;
  const { left, right } = info as b.BinaryInfo;
  const op = info.op === add ? "add" : info.op === sub ? "sub" : "mul";
  const rhs = literal(m, right, width, splat);
  if (rhs) return { input: left, width, op, constants: rhs };
  const lhs = literal(m, left, width, splat);
  if (lhs)
    return {
      input: right,
      width,
      op: op === "sub" ? "rsub" : op,
      constants: lhs,
    };
  return undefined;
}

function laneOps(m: b.Module, width: AffineWidth) {
  return width === 8 ? m.i8x16 : width === 16 ? m.i16x8 : width === 32 ? m.i32x4 : m.i64x2;
}

function vectorLiteral(m: b.Module, width: AffineWidth, lanes: readonly bigint[]): number {
  return m.v128.const(lanes.flatMap((value) =>
    Array.from({ length: width / 8 }, (_, byte) => Number((value >> BigInt(byte * 8)) & 255n)),
  ));
}

function signedDigits(value: bigint) {
  const digits: { shift: number; negative: boolean }[] = [];
  const negative = value < 0n;
  let magnitude = negative ? -value : value;
  for (let shift = 0; magnitude; shift++, magnitude >>= 1n) {
    if (!(magnitude & 1n)) continue;
    const subtract = (magnitude & 3n) === 3n;
    digits.push({ shift, negative: subtract !== negative });
    if (subtract) magnitude++;
  }
  return digits;
}

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

/** Lower wrapping qword scaling. Each SIMD rewrite evaluates its input
 * exactly once. */
export class QwordConstantProducts extends ExpressionRewriter {
  constructor(m: b.Module, private readonly schedule: "sparse" | "narrow" | "auto") {
    super(m);
  }

  runLoop(expr: number, func: number): number {
    this.currentFunction = func;
    try {
      return this.visit(expr);
    } finally {
      this.currentFunction = 0;
    }
  }

  protected rewrite(expr: number): number {
    const m = this.module;
    if (b.getExpressionId(expr) !== b.BinaryId ||
        (b.getExpressionInfo(expr) as b.BinaryInfo).op !== b.MulVecI64x2) return expr;
    const product = stage(m, expr);
    if (product?.op !== "mul" || product.width !== 64) return expr;
    const [lo, hi] = product.constants.map(value => BigInt.asUintN(64, value));
    if (lo === hi && this.schedule !== "narrow" && lo !== 0n) {
      const digits = signedDigits(BigInt.asIntN(64, lo));
      const first = digits.findIndex(digit => !digit.negative);
      const cost = digits.filter(digit => digit.shift !== 0).length + digits.length - 1 + Number(first < 0);
      if (cost <= 4) {
        const slot = digits.length > 1 ? raw._BinaryenFunctionAddVar(this.currentFunction, b.v128) : undefined;
        const input = (initial: boolean) => slot === undefined ? product.input :
          initial ? m.local.tee(slot, product.input, b.v128) : m.local.get(slot, b.v128);
        const scale = (input: number, shift: number) => shift ? m.i64x2.shl(input, m.i32.const(shift)) : input;
        const head = Math.max(first, 0);
        let result = scale(input(true), digits[head].shift);
        for (const [index, digit] of digits.entries()) {
          if (index === head) continue;
          const term = scale(input(false), digit.shift);
          result = first >= 0 && digit.negative ? m.i64x2.sub(result, term) : m.i64x2.add(result, term);
        }
        return first < 0 ? m.i64x2.neg(result) : result;
      }
    }
    if (this.schedule === "sparse" || lo > 0xffffffffn || hi > 0xffffffffn) return expr;
    const slot = raw._BinaryenFunctionAddVar(this.currentFunction, b.v128);
    const get = () => m.local.get(slot, b.v128);
    // (low + high * 2^32) * scale = low * scale + (high * scale) * 2^32.
    // Keep both low products wide and clear the even lanes in the cross term
    // with zero coefficients. The shuffle moves only register values.
    const lowWords = m.i8x16.shuffle(m.local.tee(slot, product.input, b.v128), get(),
      [0, 1, 2, 3, 8, 9, 10, 11, 0, 1, 2, 3, 8, 9, 10, 11]);
    const lowProducts = m.i64x2.extmul_low_i32x4_u(lowWords, vectorLiteral(m, 32, [lo, hi, 0n, 0n]));
    const cross = m.i32x4.mul(get(), vectorLiteral(m, 32, [0n, lo, 0n, hi]));
    return m.i64x2.add(lowProducts, cross);
  }
}

/** Factor a shared modular scale from independent inputs. The two source
 * expressions are still evaluated once each and in their original order. */
function factorIntegerProducts(m: b.Module, expr: number, qwordOnly: boolean): number {
  if (b.getExpressionId(expr) !== b.BinaryId) return expr;
  const pair = b.getExpressionInfo(expr) as b.BinaryInfo;
  const family = operations.get(pair.op);
  if (!family) return expr;
  const [width, add, sub, multiply] = family;
  if (multiply === undefined || (qwordOnly && width !== 64) || (pair.op !== add && pair.op !== sub)) return expr;
  const left = stage(m, pair.left), right = stage(m, pair.right);
  if (left?.op !== "mul" || right?.op !== "mul" || left.width !== width || right.width !== width ||
      !left.constants.every((value, lane) => BigInt.asUintN(width, value) === BigInt.asUintN(width, right.constants[lane])))
    return expr;
  const lanes = width === 16 ? m.i16x8 : width === 32 ? m.i32x4 : m.i64x2;
  const combined = pair.op === add ? lanes.add(left.input, right.input) : lanes.sub(left.input, right.input);
  return lanes.mul(combined, vectorLiteral(m, width, left.constants));
}

const widening = new Set([
  b.ExtendLowSVecI8x16ToVecI16x8, b.ExtendHighSVecI8x16ToVecI16x8,
  b.ExtendLowUVecI8x16ToVecI16x8, b.ExtendHighUVecI8x16ToVecI16x8,
  b.ExtendLowSVecI16x8ToVecI32x4, b.ExtendHighSVecI16x8ToVecI32x4,
  b.ExtendLowUVecI16x8ToVecI32x4, b.ExtendHighUVecI16x8ToVecI32x4,
  b.ExtendLowSVecI32x4ToVecI64x2, b.ExtendHighSVecI32x4ToVecI64x2,
  b.ExtendLowUVecI32x4ToVecI64x2, b.ExtendHighUVecI32x4ToVecI64x2,
]);

function stableAddress(expr: number): boolean {
  const id = b.getExpressionId(expr);
  if (id === b.LocalGetId || id === b.ConstId) return true;
  if (id !== b.BinaryId) return false;
  const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  return (op === b.AddInt32 || op === b.AddInt64) &&
    [left, right].every(value => [b.LocalGetId, b.ConstId].includes(b.getExpressionId(value)));
}

function independentVector(expr: number, depth = 0): boolean {
  const node = b.getExpressionInfo(expr);
  if (node.id === b.LocalGetId || node.id === b.ConstId) return node.type === b.v128;
  if (node.id === b.LoadId) {
    const load = node as b.LoadInfo;
    return !load.isAtomic && load.type === b.v128 && stableAddress(load.ptr);
  }
  if (node.id === b.SIMDLoadId) return stableAddress((node as b.SIMDLoadInfo).ptr);
  if (node.id !== b.UnaryId || depth === 3) return false;
  const unary = node as b.UnaryInfo;
  return widening.has(unary.op) && independentVector(unary.value, depth + 1);
}

type SignedTerm = { value: number; negative: boolean };

/** Group repeated and opposite weights across a wrapping sum. Loads may
 * move past one another only when all terms are independent reads. */
export function factorWeightedSum(m: b.Module, expr: number, laneWeightsOnly = false): number {
  if (b.getExpressionId(expr) !== b.BinaryId) return expr;
  const root = b.getExpressionInfo(expr) as b.BinaryInfo;
  const family = operations.get(root.op);
  if (!family) return expr;
  const [width, addition, subtraction, multiply] = family;
  if (width === 8 || multiply === undefined || (root.op !== addition && root.op !== subtraction)) return expr;
  if (m.getFeatures() & (b.Features.MultiMemory | b.Features.SharedEverything)) return expr;
  const minimum = -(1n << BigInt(width - 1));
  const groups = new Map<string, { weights: bigint[]; terms: SignedTerm[] }>();
  let products = 0, budget = 47;
  function collect(value: number, negative: boolean): boolean {
    if (--budget < 0) return false;
    if (b.getExpressionId(value) === b.BinaryId) {
      const pair = b.getExpressionInfo(value) as b.BinaryInfo;
      if (pair.op === addition || pair.op === subtraction)
        return collect(pair.left, negative) && collect(pair.right, negative !== (pair.op === subtraction));
    }
    const scaled = stage(m, value);
    const scaledHere = scaled?.width === width && (scaled.op === "mul" || scaled.op === "shift");
    const input = scaledHere ? scaled.input : value;
    if (!independentVector(input)) return false;
    let weights = scaledHere ? scaled.constants.map(weight => BigInt.asIntN(width, weight)) : repeat(width, 1n);
    const sign = weights.find(weight => weight !== 0n && weight !== minimum);
    if (sign !== undefined && sign < 0n) {
      weights = weights.map(weight => BigInt.asIntN(width, -weight));
      negative = !negative;
    }
    if (!weights.every(weight => weight === 1n)) products++;
    const key = weights.join(",");
    let group = groups.get(key);
    if (!group) {
      group = { weights, terms: [] };
      groups.set(key, group);
    }
    group.terms.push({ value: input, negative });
    return true;
  }
  if (!collect(expr, false)) return expr;
  const scaledGroups = [...groups.values()].filter(({ weights }) => weights.some(weight => weight !== 1n));
  if (products - scaledGroups.length < 2) return expr;
  if (laneWeightsOnly && scaledGroups.some(({ weights, terms }) =>
    terms.length > 1 && weights.every(weight => weight === weights[0]))) return expr;
  if (m.hasMemory() && m.getMemoryInfo().shared) return expr;

  const lanes = width === 16 ? m.i16x8 : width === 32 ? m.i32x4 : m.i64x2;
  function reduce(terms: readonly SignedTerm[]): SignedTerm {
    if (terms.length === 1) return terms[0];
    const mid = terms.length >> 1;
    const a = reduce(terms.slice(0, mid)), c = reduce(terms.slice(mid));
    if (a.negative === c.negative) return { value: lanes.add(a.value, c.value), negative: a.negative };
    const difference = a.negative ? lanes.sub(c.value, a.value) : lanes.sub(a.value, c.value);
    return { value: difference, negative: false };
  }
  const result = reduce([...groups.values()].map(({ weights, terms }) => {
    const { value, negative } = reduce(terms);
    const scaled = weights.some(weight => weight !== 1n) ? lanes.mul(value, vectorLiteral(m, width, weights)) : value;
    return { value: scaled, negative };
  }));
  return result.negative ? lanes.neg(result.value) : result.value;
}

export function fuseIntegerAffine(m: b.Module, expr: number, factorProducts?: IntegerProductFactoring): number {
  if (factorProducts) {
    const factored = factorIntegerProducts(m, expr, factorProducts === "qword");
    if (factored !== expr) return factored;
  }
  const outer = stage(m, expr);
  if (!outer) return expr;
  const plan = integerAffine(outer, input => stage(m, input));
  if (
    !plan ||
    plan.cost >= plan.stages ||
    (plan.scale === "mul" && (!plan.multiplies || plan.width === 8))
  )
    return expr;

  const set = (lanes: bigint[]) => vectorLiteral(m, plan.width, lanes);
  const lanes = laneOps(m, plan.width);
  const { input } = plan;
  // Evaluating the input remains mandatory even if its multiplier is zero.
  if (plan.scale === "zero")
    return m.block(null, [m.drop(input), set(plan.biases)], b.v128);
  if (plan.scale === "negate")
    return plan.biased ? lanes.sub(set(plan.biases), input) : lanes.neg(input);
  const scaled =
    plan.scale === "identity"
      ? input
      : plan.scale === "shift"
        ? lanes.shl(
            input,
            m.i32.const(plan.multipliers[0].toString(2).length - 1),
          )
        : (plan.width === 16
            ? m.i16x8
            : plan.width === 32
              ? m.i32x4
              : m.i64x2
          ).mul(input, set(plan.multipliers));
  return plan.biased ? lanes.add(scaled, set(plan.biases)) : scaled;
}
