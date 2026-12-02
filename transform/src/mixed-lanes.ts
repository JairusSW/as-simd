import { simdTarget } from "./target.js";
import b from "assemblyscript/binaryen";

const gp = new Map([
  [b.XorVec128, b.XorInt64],
  [b.AndVec128, b.AndInt64],
  [b.OrVec128, b.OrInt64],
  [b.AddVecI64x2, b.AddInt64],
  [b.SubVecI64x2, b.SubInt64],
  [b.MulVecI64x2, b.MulInt64],
]);
const shiftOps = new Map([
  [b.ShlVecI64x2, b.ShlInt64],
  [b.ShrUVecI64x2, b.ShrUInt64],
  [b.ShrSVecI64x2, b.ShrSInt64],
]);
const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenBinary(
    module: number,
    op: number,
    left: number,
    right: number,
  ): number;
};
function address(expr: number): boolean {
  const p = b.getExpressionInfo(expr) as b.BinaryInfo;
  return (
    p.id === b.LocalGetId ||
    p.id === b.ConstId ||
    (p.id === b.BinaryId &&
      p.op === b.AddInt32 &&
      address(p.left) &&
      address(p.right))
  );
}

/** Build a GP version of a closed 128-bit expression. Every vector local
 * read must follow a definition inside this store. Finish each unrolled
 * group with a SIMD iteration, or reconstruct live-out locals for an
 * all-GP group. */
export function mixedLaneStore(
  m: b.Module,
  func: number,
  expr: number,
): { body: number; period: number } | undefined {
  const store = b.getExpressionInfo(expr) as b.StoreInfo;
  if (
    store.id !== b.StoreId ||
    store.bytes !== 16 ||
    store.isAtomic ||
    store.offset < 0 ||
    store.offset > 0xfffffff7 ||
    !address(store.ptr) ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) ||
    m.getMemoryInfo().shared
  )
    return;
  let shifts = 0,
    multiplies = 0,
    masks = 0,
    loads = 0;
  const defined = new Set<number>();
  function supported(expr: number): boolean {
    const n = b.getExpressionInfo(expr);
    switch (n.id) {
      case b.LoadId: {
        const v = n as b.LoadInfo;
        loads++;
        return (
          v.type === b.v128 &&
          v.bytes === 16 &&
          !v.isAtomic &&
          v.offset >= 0 &&
          v.offset <= 0xfffffff7 &&
          address(v.ptr)
        );
      }
      case b.BlockId:
        return (
          n.type === b.v128 && (n as b.BlockInfo).children.every(supported)
        );
      case b.ConstId:
        return n.type === b.v128;
      case b.UnaryId: {
        const u = n as b.UnaryInfo;
        return (
          [
            b.SplatVecI64x2,
            b.SplatVecI8x16,
            b.SplatVecI16x8,
            b.SplatVecI32x4,
          ].includes(u.op) && b.getExpressionId(u.value) === b.ConstId
        );
      }
      case b.LocalGetId:
        return defined.has((n as b.LocalGetInfo).index);
      case b.LocalSetId: {
        const d = n as b.LocalSetInfo;
        if (!supported(d.value)) return false;
        defined.add(d.index);
        return true;
      }
      case b.BinaryId: {
        const v = n as b.BinaryInfo;
        if (v.op === b.AndVec128) masks++;
        if (v.op === b.MulVecI64x2) multiplies++;
        return gp.has(v.op) && supported(v.left) && supported(v.right);
      }
      case b.SIMDShiftId: {
        const v = n as b.SIMDShiftInfo;
        shifts++;
        return (
          shiftOps.has(v.op) &&
          b.getExpressionId(v.shift) === b.ConstId &&
          supported(v.vec)
        );
      }
      default:
        return false;
    }
  }
  if (!supported(store.value) || (loads < 1 || loads > 2) || (multiplies < 2 && shifts < 8))
    return;
  const target = simdTarget();
  // Only single-stream, unmasked word chains qualified on both architectures.
  if (target !== "x64" && (loads !== 1 || masks !== 0)) return;
  const jsc = target === "x64" && process.env["AS_SIMD_ENGINE"] === "jsc";
  // The extra source stream reversed the JSC gain in parity recovery.
  if (loads === 2 && jsc && process.env["AS_SIMD_MIXED_TWO_LOADS"] !== "1")
    return;
  let period = 2;
  if (!multiplies && (jsc ? masks > 0 : masks === 0)) period = 4;
  const singleStreamProducts = loads === 1 && multiplies >= 2 &&
    process.env["AS_SIMD_JSC_MUL_PAIR"] !== "0";
  if (jsc && (multiplies >= 4 || singleStreamProducts)) period = 1;
  if (target === "arm64") {
    const schedule = process.env["AS_SIMD_ARM_SCHEDULE"];
    if (schedule === "gp" || (schedule !== "mixed" && multiplies >= 8)) period = 1;
  }
  const newLocal = () => raw._BinaryenFunctionAddVar(func, b.i64);
  const binary = (op: number, a: number, c: number) =>
    raw._BinaryenBinary(m.ptr, op, a, c);
  const locals = new Map<number, number>();
  for (const i of defined) locals.set(i, newLocal());
  const upper =
    period === 1 ? new Map([...defined].map((i) => [i, newLocal()])) : locals;
  function lane(expr: number, high: boolean): number {
    const n = b.getExpressionInfo(expr);
    const slots = high ? upper : locals;
    switch (n.id) {
      case b.BlockId:
        return m.block(
          null,
          (n as b.BlockInfo).children.map((x) => lane(x, high)),
          b.i64,
        );
      case b.LoadId: {
        const v = n as b.LoadInfo;
        return m.i64.load(
          v.offset + (high ? 8 : 0),
          Math.min(v.align, 8),
          m.copyExpression(v.ptr),
        );
      }
      case b.LocalGetId:
        return m.local.get(slots.get((n as b.LocalGetInfo).index)!, b.i64);
      case b.LocalSetId: {
        const d = n as b.LocalSetInfo;
        const slot = slots.get(d.index)!;
        const value = lane(d.value, high);
        return d.isTee
          ? m.local.tee(slot, value, b.i64)
          : m.local.set(slot, value);
      }
      case b.ConstId: {
        const bytes = (n as b.ConstInfo).value as number[];
        const bits = new DataView(Uint8Array.from(bytes).buffer).getBigInt64(
          high ? 8 : 0,
          true,
        );
        return m.i64.const(bits);
      }
      case b.UnaryId: {
        const u = n as b.UnaryInfo;
        if (u.op === b.SplatVecI64x2) return m.copyExpression(u.value);
        const width =
          u.op === b.SplatVecI8x16 ? 8 : u.op === b.SplatVecI16x8 ? 16 : 32;
        const value = (b.getExpressionInfo(u.value) as b.ConstInfo)
          .value as number;
        const repeated = 0xffffffffffffffffn / ((1n << BigInt(width)) - 1n);
        return m.i64.const(
          BigInt.asIntN(64, repeated * BigInt.asUintN(width, BigInt(value))),
        );
      }
      case b.BinaryId: {
        const v = n as b.BinaryInfo;
        return binary(gp.get(v.op)!, lane(v.left, high), lane(v.right, high));
      }
      default: {
        const v = n as b.SIMDShiftInfo;
        const amount = (b.getExpressionInfo(v.shift) as b.ConstInfo)
          .value as number;
        return binary(
          shiftOps.get(v.op)!,
          lane(v.vec, high),
          m.i64.const(amount & 63),
        );
      }
    }
  }
  const low = newLocal();
  const dst = () => m.copyExpression(store.ptr);
  const align = Math.min(store.align, 8);
  // Snapshot both source words before the first store. Writing the high
  // word first checks the full destination span before changing its prefix.
  return {
    period,
    body: m.block(null, [
      m.local.set(low, lane(store.value, false)),
      m.i64.store(store.offset + 8, align, dst(), lane(store.value, true)),
      m.i64.store(store.offset, align, dst(), m.local.get(low, b.i64)),
      ...(period === 1
        ? [...defined].map((i) =>
            m.local.set(
              i,
              m.i64x2.replace_lane(
                m.i64x2.splat(m.local.get(locals.get(i)!, b.i64)),
                1,
                m.local.get(upper.get(i)!, b.i64),
              ),
            ),
          )
        : []),
    ]),
  };
}
