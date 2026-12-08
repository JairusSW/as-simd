import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
import { ExpressionRewriter } from "./visitor.js";

const zero = 0x0030_0030_0030_0030n;
const addSix = 0x0006_0006_0006_0006n;
const outsideNibble = 0xfff0_fff0_fff0_fff0n;
const pairMask = 0x0000_ffff_0000_ffffn;
const pairMultiplier = 0x0000_0064_0000_0001n;
const decimalWeights = 0x03e8_0064_000a_0001n;

const commutative = new Set([
  b.AddInt32, b.MulInt32, b.AddInt64, b.MulInt64,
  b.AndInt64, b.OrInt64, b.NeInt64,
]);
const supported = new Set([...commutative, b.SubInt64, b.ShrUInt64]);
const constant = (n: number | bigint) => "#" + n;
const binary = (op: number, left: string, right: string) => {
  const operands = commutative.has(op) ? [left, right].sort() : [left, right];
  return `${op}(${operands.join(",")})`;
};
const withConstant = (op: number, value: string, n: number | bigint) =>
  binary(op, value, constant(n));
const wrap = (word: string) => `wrap(${word})`;

function expected(words: number) {
  const digits = Array.from({ length: words }, (_, i) =>
    withConstant(b.SubInt64, "p" + i, zero));
  const invalid = digits.flatMap(d => [d, withConstant(b.AddInt64, d, addSix)])
    .reduce((a, d) => binary(b.OrInt64, a, d));
  const test = withConstant(b.NeInt64, withConstant(b.AndInt64, invalid, outsideNibble), 0);
  const parsed = digits.map(d => {
    const pairs = binary(b.AddInt64, withConstant(b.MulInt64, d, 10),
      withConstant(b.ShrUInt64, d, 16));
    return wrap(withConstant(b.ShrUInt64,
      withConstant(b.MulInt64, withConstant(b.AndInt64, pairs, pairMask), pairMultiplier), 32));
  });
  const result = words === 1 ? parsed[0] :
    binary(b.AddInt32, withConstant(b.MulInt32, parsed[0], 10000), parsed[1]);
  return { test, result };
}

function matchDigits(m: b.Module, fn: b.FunctionInfo): number {
  if (!fn.body || fn.results !== b.i32 || b.getExpressionId(fn.body) !== b.BlockId)
    return 0;
  const params = b.expandType(fn.params);
  if (!params.length || params.length > 2 || params.some(p => p !== b.i64))
    return 0;
  const { children } = b.getExpressionInfo(fn.body) as b.BlockInfo;
  if (children.length < 3 || children.length > 12) return 0;
  const wanted = expected(params.length);
  const definitions = new Map(params.map((_, i) => [i, "p" + i]));
  let budget = 128;
  const formula = (expr: number): string | undefined => {
    if (!expr || --budget < 0) return;
    let n = b.getExpressionInfo(expr);
    if (n.id === b.GlobalGetId) {
      const ref = m.getGlobal((n as b.GlobalGetInfo).name);
      if (!ref) return;
      const g = b.getGlobalInfo(ref);
      if (g.mutable || !g.init) return;
      expr = g.init;
      n = b.getExpressionInfo(expr);
      if (n.id !== b.ConstId) return;
    }
    if (n.id === b.ConstId && (n.type === b.i32 || n.type === b.i64)) {
      const value = integerConstantValue(expr, n.type === b.i32 ? 32 : 64);
      if (value !== null) return constant(value);
    }
    if (n.id === b.LocalGetId) return definitions.get((n as b.LocalGetInfo).index);
    if (n.id === b.UnaryId) {
      const u = n as b.UnaryInfo;
      if (u.op !== b.WrapInt64) return;
      const word = formula(u.value);
      return word && wrap(word);
    }
    if (n.id !== b.BinaryId) return;
    const arithmetic = n as b.BinaryInfo;
    if (!supported.has(arithmetic.op)) return;
    const left = formula(arithmetic.left), right = formula(arithmetic.right);
    return left && right && left.length + right.length < 1536
      ? binary(arithmetic.op, left, right) : undefined;
  };

  let guarded = false;
  for (const [i, expr] of children.entries()) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.LocalSetId) {
      const { index, value, isTee } = n as b.LocalSetInfo;
      const symbolic = formula(value);
      if (isTee || !symbolic || definitions.has(index)) return 0;
      definitions.set(index, symbolic);
    } else if (n.id === b.IfId) {
      const branch = n as b.IfInfo;
      if (guarded || branch.ifFalse || formula(branch.condition) !== wanted.test ||
          b.getExpressionId(branch.ifTrue) !== b.ReturnId ||
          formula((b.getExpressionInfo(branch.ifTrue) as b.ReturnInfo).value) !== constant(0xffffffff))
        return 0;
      guarded = true;
    } else if (n.id === b.ReturnId && i === children.length - 1 && guarded &&
        formula((n as b.ReturnInfo).value) === wanted.result) {
      return params.length;
    } else return 0;
  }
  return 0;
}

function swarBody(m: b.Module, slots: readonly number[]): number {
  const int = (k: bigint | number) => m.i64.const(BigInt.asIntN(64, BigInt(k)));
  const digits = (i: number) => m.local.get(slots[i], b.i64);
  const initial = slots.map((slot, i) =>
    m.local.set(slot, m.i64.sub(m.local.get(i, b.i64), int(zero))));
  const bad = initial.map((_, i) =>
    m.i64.or(digits(i), m.i64.add(digits(i), int(addSix)))).reduce((a, x) => m.i64.or(a, x));
  // With digits 0..9 every partial sum is <= 9999, so carry never crosses a
  // 16-bit lane. The highest lane of this product is the complete value.
  const part = (i: number) => m.i32.wrap(m.i64.shr_u(
    m.i64.mul(digits(i), int(decimalWeights)), int(48)));
  const result = slots.length === 1 ? part(0) :
    m.i32.add(m.i32.mul(part(0), m.i32.const(10000)), part(1));
  return m.block(null, [...initial, m.if(
    m.i64.eqz(m.i64.and(bad, int(outsideNibble))), result, m.i32.const(-1),
  )], b.i32);
}

function addVectorFold(m: b.Module): string {
  const digits = () => m.local.get(1, b.v128);
  const products = () => m.local.get(2, b.v128);
  const coeff = m.v128.const([1000, 100, 10, 1, 1000, 100, 10, 1].flatMap(
    n => [n & 255, n >> 8]));
  const sum = (i: number) =>
    m.i32.add(m.i32x4.extract_lane(products(), i), m.i32x4.extract_lane(products(), i + 1));
  let name = "as-simd.decimal8";
  while (m.getFunction(name)) name += ".";
  // In the SWAR check an accepted word has four lanes in 0..9, so adding the
  // ASCII bias reconstructs the original word without carrying. The per-lane
  // SIMD subtract and unsigned comparison therefore accept the same inputs.
  m.addFunction(name, b.v128, b.i32, [b.v128, b.v128], m.block(null, [
    m.local.set(1, m.i16x8.sub(m.local.get(0, b.v128), m.i16x8.splat(m.i32.const(48)))),
    m.if(m.v128.any_true(m.i16x8.gt_u(digits(), m.i16x8.splat(m.i32.const(9)))),
      m.return(m.i32.const(-1))),
    m.local.set(2, m.i32x4.dot_i16x8_s(digits(), coeff)),
    m.i32.add(m.i32.mul(sum(0), m.i32.const(10000)), sum(2)),
  ], b.i32));
  return name;
}

class VectorDigitCalls extends ExpressionRewriter {
  rewrites = 0;
  private vectorFold: string | undefined;

  constructor(module: b.Module, private readonly decimal8: ReadonlySet<string>) {
    super(module);
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.CallId) return expr;
    const call = b.getExpressionInfo(expr) as b.CallInfo;
    if (call.isReturn || !this.decimal8.has(call.target) || call.operands.length !== 2 ||
        call.operands.some(x => b.getExpressionId(x) !== b.LoadId)) return expr;
    const [lo, hi] = call.operands.map(x => b.getExpressionInfo(x) as b.LoadInfo);
    if (lo.isAtomic || hi.isAtomic || lo.bytes !== 8 || hi.bytes !== 8 ||
        (hi.offset >>> 0) !== (lo.offset >>> 0) + 8 || (lo.offset >>> 0) > 0xfffffff0)
      return expr;
    const first = b.getExpressionInfo(lo.ptr);
    const second = b.getExpressionInfo(hi.ptr);
    if (second.id !== b.LocalGetId ||
        !((first.id === b.LocalGetId) || (first.id === b.LocalSetId && (first as b.LocalSetInfo).isTee)) ||
        (first as b.LocalGetInfo | b.LocalSetInfo).index !== (second as b.LocalGetInfo).index)
      return expr;
    // Both reads cover the same 16 bytes with no intervening side effects.
    // Keep the original base evaluation, including a local tee before a trap.
    this.vectorFold ??= addVectorFold(this.module);
    this.rewrites++;
    return this.module.call(this.vectorFold, [this.module.v128.load(lo.offset, 1, lo.ptr)], b.i32);
  }
}

export function foldDecimalDigits(m: b.Module): number {
  const mode = process.env["AS_SIMD_DECIMAL_FOLD"];
  if (mode !== "gp" && mode !== "simd") return 0;
  const decimal8 = new Set<string>();
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(func: number, type: number): number;
    _BinaryenFunctionSetBody(func: number, body: number): void;
  };
  let rewrites = 0;
  for (let i = 0; i < m.getNumFunctions(); i++) {
    const func = m.getFunctionByIndex(i);
    const info = b.getFunctionInfo(func);
    const words = matchDigits(m, info);
    if (!words) continue;
    const slots = Array.from({ length: words }, () => raw._BinaryenFunctionAddVar(func, b.i64));
    raw._BinaryenFunctionSetBody(func, swarBody(m, slots));
    if (words === 2) decimal8.add(info.name);
    rewrites++;
  }
  if (mode === "simd" && decimal8.size && m.getFeatures() & b.Features.SIMD128 &&
      !(m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) &&
      m.hasMemory() && !m.getMemoryInfo().shared) {
    const calls = new VectorDigitCalls(m, decimal8);
    calls.run();
    rewrites += calls.rewrites;
  }
  return rewrites;
}
