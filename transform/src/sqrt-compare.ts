import b from "assemblyscript/binaryen";
import { immutableConstantInput } from "./integer-splat.js";
import { ExpressionRewriter } from "./visitor.js";

const families = [
  { width: 32, fraction: 23, bias: 127, vector: false, sqrt: b.SqrtFloat32, abs: b.AbsFloat32,
    add: b.AddFloat32, mul: b.MulFloat32,
    comparisons: [b.LtFloat32, b.LeFloat32, b.GtFloat32, b.GeFloat32, b.EqFloat32, b.NeFloat32] },
  { width: 64, fraction: 52, bias: 1023, vector: false, sqrt: b.SqrtFloat64, abs: b.AbsFloat64,
    add: b.AddFloat64, mul: b.MulFloat64,
    comparisons: [b.LtFloat64, b.LeFloat64, b.GtFloat64, b.GeFloat64, b.EqFloat64, b.NeFloat64] },
  { width: 32, fraction: 23, bias: 127, vector: true, sqrt: b.SqrtVecF32x4, abs: b.AbsVecF32x4,
    add: b.AddVecF32x4, mul: b.MulVecF32x4, splat: b.SplatVecF32x4,
    comparisons: [b.LtVecF32x4, b.LeVecF32x4, b.GtVecF32x4, b.GeVecF32x4, b.EqVecF32x4, b.NeVecF32x4] },
  { width: 64, fraction: 52, bias: 1023, vector: true, sqrt: b.SqrtVecF64x2, abs: b.AbsVecF64x2,
    add: b.AddVecF64x2, mul: b.MulVecF64x2, splat: b.SplatVecF64x2,
    comparisons: [b.LtVecF64x2, b.LeVecF64x2, b.GtVecF64x2, b.GeVecF64x2, b.EqVecF64x2, b.NeVecF64x2] },
] as const;
type Family = typeof families[number];
type Format = Pick<Family, "width" | "fraction" | "bias">;
const comparisons = new Map<number, { family: Family; predicate: number }>(
  families.flatMap(family => family.comparisons.map((op, predicate) => [op, { family, predicate }] as const)),
);
const reversed = [2, 3, 0, 1, 4, 5];
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

function signBit(format: Format): bigint {
  return 1n << BigInt(format.width - 1);
}

function infinity(format: Format): bigint {
  return BigInt(2 * format.bias + 1) << BigInt(format.fraction);
}

function dyadic(bits: bigint, { fraction, bias }: Format) {
  const implicit = 1n << BigInt(fraction);
  const exponent = Number(bits >> BigInt(fraction));
  return {
    mantissa: (bits & (implicit - 1n)) | (exponent ? implicit : 0n),
    exponent: Math.max(exponent, 1) - bias - fraction,
  };
}

/** The largest input for which the ordered greater-than test is false.
 * Round-to-nearest crosses at the exact midpoint between adjacent roots.
 * Squaring that dyadic midpoint preserves the distinction between a
 * tie and the nearest representable input on either side of it. */
function lastFalse(format: Format, bits: bigint, strict: boolean): bigint {
  const sign = signBit(format), inf = infinity(format), magnitude = bits & (sign - 1n);
  if (magnitude > inf) return inf;
  if ((bits >= sign && magnitude !== 0n) || (!strict && magnitude === 0n)) return sign | 1n;
  if (magnitude === inf) return strict ? inf : inf - 1n;
  if (strict && magnitude === inf - 1n) return inf - 1n;
  const boundary = strict ? magnitude + 1n : magnitude;
  const a = dyadic(boundary - 1n, format), c = dyadic(boundary, format);
  const exponent = Math.min(a.exponent, c.exponent);
  const sum = (a.mantissa << BigInt(a.exponent - exponent)) + (c.mantissa << BigInt(c.exponent - exponent));
  const square = sum * sum, squareExponent = 2 * (exponent - 1);
  const tieRoundsUp = (boundary & 1n) === 0n;
  let low = 0n, high = inf;
  while (low < high) {
    const middle = (low + high) >> 1n;
    const input = dyadic(middle, format);
    const common = Math.min(input.exponent, squareExponent);
    const x = input.mantissa << BigInt(input.exponent - common);
    const edge = square << BigInt(squareExponent - common);
    if (x > edge || (x === edge && tieRoundsUp)) high = middle;
    else low = middle + 1n;
  }
  return low - 1n;
}

function constantBits(m: b.Module, expr: number, family: Family): bigint[] | undefined {
  let node = b.getExpressionInfo(immutableConstantInput(m, expr));
  const splat = family.vector && node.id === b.UnaryId && (node as b.UnaryInfo).op === family.splat;
  if (splat) node = b.getExpressionInfo(immutableConstantInput(m, (node as b.UnaryInfo).value));
  if (node.id !== b.ConstId) return;
  const { value } = node as b.ConstInfo;
  if (family.vector && !splat) {
    if (!Array.isArray(value)) return;
    const view = new DataView(Uint8Array.from(value).buffer);
    return family.width === 32 ? [0, 4, 8, 12].map(i => BigInt(view.getUint32(i, true))) :
      [0, 8].map(i => view.getBigUint64(i, true));
  }
  if (typeof value !== "number") return;
  const view = new DataView(new ArrayBuffer(8));
  if (family.width === 32) view.setFloat32(0, value, true);
  else view.setFloat64(0, value, true);
  const bits = family.width === 32 ? BigInt(view.getUint32(0, true)) : view.getBigUint64(0, true);
  return Array(splat ? 128 / family.width : 1).fill(bits);
}

function literal(m: b.Module, family: Family, bits: readonly bigint[]): number {
  const bytes = new Uint8Array(family.vector ? 16 : family.width / 8);
  const view = new DataView(bytes.buffer);
  for (const [i, value] of bits.entries()) {
    if (family.width === 32) view.setUint32(i * 4, Number(value), true);
    else view.setBigUint64(i * 8, value, true);
  }
  return family.vector ? m.v128.const([...bytes]) : family.width === 32 ?
    m.f32.const(view.getFloat32(0, true)) : m.f64.const(view.getFloat64(0, true));
}

/** NaNs remain unordered in the replacement comparison. */
function nonnegative(expr: number, family: Family, depth = 5): boolean {
  if (depth === 0) return false;
  const node = b.getExpressionInfo(expr);
  if (node.id === b.UnaryId) {
    const { op } = node as b.UnaryInfo;
    return op === family.sqrt || op === family.abs;
  }
  if (node.id !== b.BinaryId) return false;
  const { op, left, right } = node as b.BinaryInfo;
  if (op === family.add) return nonnegative(left, family, depth - 1) && nonnegative(right, family, depth - 1);
  if (op !== family.mul) return false;
  const a = b.getExpressionInfo(left), c = b.getExpressionInfo(right);
  // A tee is evaluated before the right operand reads the saved value.
  return c.id === b.LocalGetId &&
    (a.id === b.LocalGetId || (a.id === b.LocalSetId && (a as b.LocalSetInfo).isTee)) &&
    (a as b.LocalGetInfo | b.LocalSetInfo).index === (c as b.LocalGetInfo).index;
}

export class SqrtComparisons extends ExpressionRewriter {
  private readonly bounds = new Map<string, bigint>();
  rewrites = 0;

  constructor(module: b.Module, private readonly vectorOnly = false) {
    super(module);
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.BinaryId) return expr;
    const result = this.lower(expr, this.currentFunction);
    if (result !== expr) this.rewrites++;
    return result;
  }

  private cutoff(family: Family, constants: readonly bigint[], strict: boolean, less: boolean): number {
    const bits = constants.map(value => {
      if (less && (value & (signBit(family) - 1n)) > infinity(family)) return signBit(family) | 1n;
      const key = `${family.width}:${value}:${strict}`;
      let limit = this.bounds.get(key);
      if (limit === undefined) {
        limit = lastFalse(family, value, strict);
        this.bounds.set(key, limit);
      }
      return limit;
    });
    return literal(this.module, family, bits);
  }

  lower(expr: number, func: number): number {
    const pair = b.getExpressionInfo(expr) as b.BinaryInfo;
    const match = comparisons.get(pair.op);
    if (!match || (this.vectorOnly && !match.family.vector)) return expr;
    const { family } = match;
    const rootInput = (ref: number) => {
      const node = b.getExpressionInfo(ref) as b.UnaryInfo;
      return node.id === b.UnaryId && node.op === family.sqrt ? node.value : undefined;
    };
    const left = rootInput(pair.left);
    const input = left ?? rootInput(pair.right);
    if (input === undefined) return expr;
    const constants = constantBits(this.module, left === undefined ? pair.left : pair.right, family);
    if (!constants) return expr;

    const m = this.module;
    const predicate = left === undefined ? reversed[match.predicate] : match.predicate;
    const ops = family.vector ? family.width === 32 ? m.f32x4 : m.f64x2 : family.width === 32 ? m.f32 : m.f64;
    if (predicate === 2 || predicate === 3) return ops.gt(input, this.cutoff(family, constants, predicate === 2, false));
    if (predicate < 2 && nonnegative(input, family))
      return ops.le(input, this.cutoff(family, constants, predicate === 1, true));
    const type = family.vector ? b.v128 : family.width === 32 ? b.f32 : b.f64;
    const direct = b.getExpressionId(input) === b.LocalGetId;
    const slot = direct ? (b.getExpressionInfo(input) as b.LocalGetInfo).index : raw._BinaryenFunctionAddVar(func, type);
    const first = direct ? input : m.local.tee(slot, input, type);
    const second = m.local.get(slot, type);
    const join = family.vector ? m.v128.and : m.i32.and;
    if (predicate < 2) {
      const zero = literal(m, family, constants.map(() => 0n));
      return join(ops.ge(first, zero), ops.le(second, this.cutoff(family, constants, predicate === 1, true)));
    }
    const equal = join(ops.gt(first, this.cutoff(family, constants, false, false)),
      ops.le(second, this.cutoff(family, constants, true, false)));
    if (predicate === 4) return equal;
    return family.vector ? m.v128.not(equal) : m.i32.eqz(equal);
  }
}
