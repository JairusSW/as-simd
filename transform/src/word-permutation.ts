import b from "assemblyscript/binaryen";
import { hasDedicatedShuffle, preferOneInputSwizzle, preferReverseSwizzle, reverseWordMask } from "./byte-rotate.js";
import { ExpressionRewriter } from "./visitor.js";
import { integerConstantValue } from "./swar.js";

function get(expr: number): number | undefined {
  if (b.getExpressionId(expr) === b.LocalGetId)
    return (b.getExpressionInfo(expr) as b.LocalGetInfo).index;
  return undefined;
}

// Replay only the scalar temporary assignments needed at a vector-aligned exit.
// Read the saved input vector, since an overlapping store may have changed memory.
class LastWord extends ExpressionRewriter {
  constructor(
    m: b.Module,
    private readonly vector: number,
    private readonly size: number,
  ) {
    super(m);
  }
  restore(value: number): number {
    return this.module.drop(this.visit(this.module.copyExpression(value)));
  }
  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.LoadId) return expr;
    const x = this.module.local.get(this.vector, b.v128);
    if (this.size === 2) return this.module.i16x8.extract_lane_u(x, 7);
    if (this.size === 4) return this.module.i32x4.extract_lane(x, 3);
    return this.module.i64x2.extract_lane(x, 1);
  }
}

// Prove each output byte is copied from one input byte. -1 represents zero.
export function widenWordPermutation(
  m: b.Module,
  func: number,
  body: number[],
  count: number,
  saved: number,
  loop: string,
): number {
  if (body.length < 2 || body.length > 3) return 0;
  if (b.getExpressionId(body[0]) !== b.StoreId) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (![2, 4, 8].includes(store.bytes) || store.offset || store.isAtomic)
    return 0;
  if (
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) ||
    m.getMemoryInfo().shared
  )
    return 0;
  const dst = get(store.ptr);
  if (dst === undefined) return 0;
  const size = store.bytes;
  const pointers = new Set<number>();
  for (const update of body.slice(1)) {
    if (b.getExpressionId(update) !== b.LocalSetId) return 0;
    const set = b.getExpressionInfo(update) as b.LocalSetInfo;
    if (
      set.isTee ||
      pointers.has(set.index) ||
      set.index === count ||
      set.index === saved
    )
      return 0;
    if (b.getExpressionId(set.value) !== b.BinaryId) return 0;
    const add = b.getExpressionInfo(set.value) as b.BinaryInfo;
    if (
      add.op !== b.AddInt32 ||
      get(add.left) !== set.index ||
      integerConstantValue(add.right, 32) !== BigInt(size)
    )
      return 0;
    pointers.add(set.index);
  }
  if (!pointers.has(dst)) return 0;
  const bits = size === 8 ? 64 : 32;
  const bytes = bits / 8;
  const { and, or, xor, shl, shr_u, rotl, rotr } =
    bits === 64
      ? {
          and: b.AndInt64,
          or: b.OrInt64,
          xor: b.XorInt64,
          shl: b.ShlInt64,
          shr_u: b.ShrUInt64,
          rotl: b.RotLInt64,
          rotr: b.RotRInt64,
        }
      : {
          and: b.AndInt32,
          or: b.OrInt32,
          xor: b.XorInt32,
          shl: b.ShlInt32,
          shr_u: b.ShrUInt32,
          rotl: b.RotLInt32,
          rotr: b.RotRInt32,
        };
  let src: number | undefined,
    budget = 72;
  const locals = new Map<number, number[]>();
  function trace(expr: number): number[] | undefined {
    if (--budget < 0) return;
    if (
      ![b.LocalGetId, b.LocalSetId, b.LoadId, b.BinaryId].includes(
        b.getExpressionId(expr),
      )
    )
      return;
    const n = b.getExpressionInfo(expr);
    if (n.type !== (bits === 64 ? b.i64 : b.i32)) return;
    if (n.id === b.LocalGetId) return locals.get((n as b.LocalGetInfo).index);
    if (n.id === b.LocalSetId) {
      const tee = n as b.LocalSetInfo;
      if (!tee.isTee || pointers.has(tee.index) || tee.index === count) return;
      const value = trace(tee.value);
      if (value) locals.set(tee.index, value);
      return value;
    }
    if (n.id === b.LoadId) {
      const load = n as b.LoadInfo;
      if (
        src !== undefined ||
        load.bytes !== size ||
        load.offset ||
        load.isSigned ||
        load.isAtomic
      )
        return;
      src = get(load.ptr);
      if (src === undefined || !pointers.has(src)) return;
      return Array.from({ length: bytes }, (_, i) => (i < size ? i : -1));
    }
    if (n.id !== b.BinaryId) return;
    const op = n as b.BinaryInfo;
    const left = trace(op.left);
    if (!left) return;
    if (op.op === or || op.op === xor) {
      const right = trace(op.right);
      if (!right || left.some((v, i) => v >= 0 && right[i] >= 0)) return;
      return left.map((v, i) => (v >= 0 ? v : right[i]));
    }
    let k = integerConstantValue(op.right, bits);
    if (k === null) {
      // AssemblyScript masks shift distances for its subword integer types.
      if (b.getExpressionId(op.right) !== b.BinaryId) return;
      const mask = b.getExpressionInfo(op.right) as b.BinaryInfo;
      if (mask.op !== and) return;
      const a = integerConstantValue(mask.left, bits),
        c = integerConstantValue(mask.right, bits);
      if (a !== null && c !== null) k = a & c;
    }
    if (k === null) return;
    if (op.op === and) {
      const mask = left.map((_, i) => Number((k >> BigInt(8 * i)) & 255n));
      if (mask.some((v) => v !== 0 && v !== 255)) return;
      return left.map((v, i) => (mask[i] ? v : -1));
    }
    if (![shl, shr_u, rotl, rotr].includes(op.op)) return;
    const shift = Number(k & BigInt(bits - 1));
    if (shift % 8) return;
    const offset = (op.op === shl || op.op === rotl ? -shift : shift) / 8;
    return left.map(
      (_, i) =>
        left[
          op.op === rotl || op.op === rotr
            ? (i + offset) & (bytes - 1)
            : i + offset
        ] ?? -1,
    );
  }
  const lanes = trace(store.value)?.slice(0, size);
  if (
    !lanes ||
    src === undefined ||
    pointers.size !== (dst === src ? 1 : 2) ||
    lanes.some((i) => i < 0) ||
    lanes.every((v, i) => v === i)
  )
    return 0;
  const source = src;
  const local = (i: number) => m.local.get(i, b.i32);
  const ptr = (i: number) => m.i64.extend_u(local(i));
  const limit = () =>
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const fits = (i: number) =>
    m.i64.le_u(
      m.i64.add(ptr(i), m.i64.shl(ptr(count), m.i64.const(Math.log2(size)))),
      limit(),
    );
  const words = 16 / size;
  const safeOrder = m.i32.or(
    m.i32.le_u(local(dst), local(source)),
    m.i32.ge_u(m.i32.sub(local(dst), local(source)), m.i32.const(16)),
  );
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(f: number, t: number): number;
  };
  const v = raw._BinaryenFunctionAddVar(func, b.v128);
  const mask = Array.from(
    { length: 16 },
    (_, i) => (i & -size) + lanes[i % size],
  );
  const useSwizzle = (preferReverseSwizzle() && reverseWordMask(mask)) ||
    (preferOneInputSwizzle() && !hasDedicatedShuffle(mask));
  const restoreLast = process.env["AS_SIMD_WORD_PERM_LAST"] !== "0";
  const enough = (vectors: number) =>
    (restoreLast ? m.i32.ge_u : m.i32.gt_u)(
      local(count),
      m.i32.const(words * vectors),
    );
  const run = (vectors: number) => {
    const label = loop + "-word-permutation" + (vectors === 1 ? "" : "-bulk");
    const steps: number[] = [];
    for (let i = 0; i < vectors; i++) {
      steps.push(
        m.local.set(v, m.v128.load(i * 16, 1, local(source))),
        m.v128.store(
          i * 16,
          1,
          local(dst),
          useSwizzle
            ? m.i8x16.swizzle(m.local.get(v, b.v128), m.v128.const(mask))
            : m.i8x16.shuffle(
                m.local.get(v, b.v128),
                m.local.get(v, b.v128),
                mask,
              ),
        ),
      );
    }
    for (const i of pointers)
      steps.push(
        m.local.set(i, m.i32.add(local(i), m.i32.const(vectors * 16))),
      );
    steps.push(
      m.local.set(count, m.i32.sub(local(count), m.i32.const(words * vectors))),
      m.br(label, enough(vectors)),
    );
    return m.loop(label, m.block(null, steps));
  };
  const unroll = process.env["AS_SIMD_WORD_PERM_WIDTH"] !== "1";
  const fast = unroll
    ? m.block(null, [m.if(enough(4), run(4)), m.if(enough(1), run(1))])
    : run(1);
  return m.if(
    m.i32.and(
      enough(1),
      m.i32.and(safeOrder, m.i32.and(fits(dst), fits(source))),
    ),
    restoreLast
      ? m.block(null, [
          fast,
          m.if(
            m.i32.eqz(local(count)),
            new LastWord(m, v, size).restore(store.value),
          ),
        ])
      : fast,
  );
}
