import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";

// Each output bit is an affine expression over the 128 input bits. The
// extra bit represents the constant 1. Reject nonlinear operations unless
// their operands simplify exactly, e.g. OR with a known zero.
const one = 1n << 128n;
const bits = (f: (i: number) => bigint) =>
  Array.from({ length: 128 }, (_, i) => f(i));
const identity = bits((i) => 1n << BigInt(i));

function tables(value: bigint[]): number[][] | undefined {
  const result = [new Array<number>(16).fill(0), new Array<number>(16).fill(0)];
  for (let i = 0; i < 128; i++) {
    const start = i & ~7;
    const inputs = value[i] & ~one;
    if (inputs & ~(255n << BigInt(start))) return;
    const mask = Number(inputs >> BigInt(start));
    const invert = Number(!!(value[i] & one));
    // Every byte must implement the same pair of lookup tables.
    if (i >= 8) {
      const first = value[i % 8];
      if (
        (first & one) !== (value[i] & one) ||
        (first & ~one) << BigInt(i & ~7) !== inputs
      )
        return;
      continue;
    }
    for (let x = 0; x < 16; x++) {
      // The low and high input nibbles contribute independently under XOR.
      // Put the affine bias in just one table, at the natural nibble position.
      for (let half = 0; half < 2; half++) {
        let p = x & (mask >>> (half * 4));
        p ^= p >>> 2;
        p ^= p >>> 1;
        const bias = half === i >>> 2 ? invert : 0;
        result[half][x] |= ((p & 1) ^ bias) << i;
      }
    }
  }
  return result;
}

function load(expr: number, scalar: boolean): boolean {
  if (b.getExpressionId(expr) !== b.LoadId) return false;
  const n = b.getExpressionInfo(expr) as b.LoadInfo;
  // Hoisting a source containing a local write could move it across
  // another expression that observes that local.
  return (
    n.type === (scalar ? b.i64 : b.v128) &&
    n.bytes === (scalar ? 8 : 16) &&
    b.getExpressionType(n.ptr) === b.i32 &&
    b.getExpressionId(n.ptr) === b.LocalGetId
  );
}

export function nibbleTableStore(
  m: b.Module,
  func: number,
  expr: number,
): number {
  if (b.getExpressionId(expr) !== b.StoreId) return 0;
  const store = b.getExpressionInfo(expr) as b.StoreInfo;
  const scalar =
    store.bytes === 8 && b.getExpressionType(store.value) === b.i64;
  if (!scalar && store.bytes !== 16) return 0;
  const xor = scalar ? b.XorInt64 : b.XorVec128;
  const and = scalar ? b.AndInt64 : b.AndVec128;
  const or = scalar ? b.OrInt64 : b.OrVec128;
  let anchor = 0,
    shifts = 0;
  const locals = new Map<number, bigint[]>();
  let remaining = 256;
  function evaluate(expr: number): bigint[] | undefined {
    if (--remaining < 0) return;
    const n = b.getExpressionInfo(expr);
    if (
      n.id === b.LoadId ||
      (n.id === b.BinaryId &&
        (n as b.BinaryInfo).op === xor &&
        load((n as b.BinaryInfo).left, scalar) &&
        load((n as b.BinaryInfo).right, scalar))
    ) {
      if (anchor || (n.id === b.LoadId && !load(expr, scalar))) return;
      anchor = expr;
      return identity;
    }
    switch (n.id) {
      case b.BlockId: {
        let v;
        for (const child of (n as b.BlockInfo).children) {
          v = evaluate(child);
          if (!v) return;
        }
        return v;
      }
      case b.LocalGetId:
        return locals.get((n as b.LocalGetInfo).index);
      case b.LocalSetId: {
        const s = n as b.LocalSetInfo;
        const v = evaluate(s.value);
        if (v) locals.set(s.index, v);
        return v;
      }
      case b.ConstId: {
        if (scalar && n.type === b.i64) {
          const value = integerConstantValue(expr, 64)!;
          return bits((i) => (value & (1n << BigInt(i & 63)) ? one : 0n));
        }
        if (n.type !== b.v128) return;
        const bytes = (n as b.ConstInfo).value as number[];
        return bits((i) => (bytes[i >>> 3] & (1 << (i & 7)) ? one : 0n));
      }
      case b.UnaryId: {
        const u = n as b.UnaryInfo;
        if (
          u.op !== b.SplatVecI8x16 ||
          b.getExpressionId(u.value) !== b.ConstId
        )
          return;
        const byte = (b.getExpressionInfo(u.value) as b.ConstInfo)
          .value as number;
        return bits((i) => (byte & (1 << (i & 7)) ? one : 0n));
      }
      case b.SIMDShiftId: {
        const s = n as b.SIMDShiftInfo;
        if (
          ![
            b.ShlVecI64x2,
            b.ShrUVecI64x2,
            b.ShlVecI8x16,
            b.ShrUVecI8x16,
            b.ShrSVecI8x16,
          ].includes(s.op) ||
          b.getExpressionId(s.shift) !== b.ConstId
        )
          return;
        const v = evaluate(s.vec);
        if (!v) return;
        const width =
          s.op === b.ShlVecI64x2 || s.op === b.ShrUVecI64x2 ? 64 : 8;
        const count =
          ((b.getExpressionInfo(s.shift) as b.ConstInfo).value as number) &
          (width - 1);
        const left = s.op === b.ShlVecI64x2 || s.op === b.ShlVecI8x16;
        shifts++;
        return bits((i) => {
          const j = i + (left ? -count : count);
          const start = i & -width;
          if (j >= start && j < start + width) return v[j];
          return s.op === b.ShrSVecI8x16 ? v[start + width - 1] : 0n;
        });
      }
      case b.BinaryId: {
        const s = n as b.BinaryInfo;
        if (scalar && (s.op === b.ShlInt64 || s.op === b.ShrUInt64)) {
          const amount = integerConstantValue(s.right, 64);
          if (amount === null) return;
          const v = evaluate(s.left);
          if (!v) return;
          const count = Number(amount & 63n);
          shifts++;
          return bits((i) => {
            const j = i + (s.op === b.ShlInt64 ? -count : count);
            return i >> 6 === j >> 6 ? v[j] : 0n;
          });
        }
        if (![and, or, xor, b.AddVecI8x16].includes(s.op)) return;
        const x = evaluate(s.left);
        if (!x) return;
        const y = evaluate(s.right);
        if (!y) return;
        if (s.op === b.AddVecI8x16) {
          // For equal inputs the only carries are a one-bit lane shift.
          if (!x.every((bit, i) => bit === y[i])) return;
          shifts++;
          return bits((i) => ((i & 7) === 0 ? 0n : x[i - 1]));
        }
        const out = [];
        for (let i = 0; i < 128; i++) {
          const a = x[i],
            c = y[i];
          if (s.op === xor) out.push(a ^ c);
          else if (a === c) out.push(a);
          else if (a === 0n || c === 0n) out.push(s.op === and ? 0n : a | c);
          else if (a === one || c === one)
            out.push(s.op === or ? one : a === one ? c : a);
          else return;
        }
        return out;
      }
      default:
        return;
    }
  }

  const v = evaluate(store.value);
  if (!v || !anchor || shifts < 6) return 0;
  const output = tables(v);
  if (!output) return 0;
  const saved = [];
  for (const [index, value] of locals) {
    const t = tables(value);
    if (!t) return 0;
    saved.push({ index, t });
  }
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(f: number, type: number): number;
  };
  const input = raw._BinaryenFunctionAddVar(func, b.v128);
  const get = () => m.local.get(input, b.v128);
  const mask = () => m.v128.const(Array(16).fill(15));
  const lookup = ([low, high]: number[][]) => {
    const usedBits = (table: number[]) => table.reduce((a, x) => a | x, 0);
    const combine = usedBits(low) & usedBits(high) ? m.v128.xor : m.v128.or;
    const result = combine(
      m.i8x16.swizzle(m.v128.const(low), m.v128.and(get(), mask())),
      m.i8x16.swizzle(
        m.v128.const(high),
        m.v128.and(m.i16x8.shr_u(get(), m.i32.const(4)), mask()),
      ),
    );
    return scalar ? m.i64x2.extract_lane(result, 0) : result;
  };
  // Publish the final value of every local. Binaryen can discard writes to
  // dead temporaries while retaining values consumed beyond this store.
  const value = m.block(
    null,
    [
      m.local.set(
        input,
        scalar
          ? m.i64x2.splat(m.copyExpression(anchor))
          : m.copyExpression(anchor),
      ),
      ...saved.map(({ index, t }) => m.local.set(index, lookup(t))),
      lookup(output),
    ],
    scalar ? b.i64 : b.v128,
  );
  const copy = m.copyExpression(expr);
  (
    b as unknown as { _BinaryenStoreSetValue(e: number, v: number): void }
  )._BinaryenStoreSetValue(copy, value);
  return copy;
}
