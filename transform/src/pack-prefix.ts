import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

function node<T extends b.ExpressionInfo>(
  expr: number,
  id: number,
): T | undefined {
  return expr && b.getExpressionId(expr) === id
    ? (b.getExpressionInfo(expr) as T)
    : undefined;
}
const binary = (expr: number, op: number) => {
  const pair = node<b.BinaryInfo>(expr, b.BinaryId);
  return pair?.op === op ? pair : undefined;
};
const unary = (expr: number, op: number) => {
  const test = node<b.UnaryInfo>(expr, b.UnaryId);
  return test?.op === op ? test.value : 0;
};
const get = (expr: number) => node<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const constant = (expr: number) => node<b.ConstInfo>(expr, b.ConstId)?.value;

function maskedLoad(m: b.Module, expr: number, offset: number) {
  const and = binary(unary(expr, b.AnyTrueVec128), b.AndVec128);
  if (!and) return;
  const mask = integerSplat(m, and.right, 16);
  const tee = node<b.LocalSetInfo>(and.left, b.LocalSetId);
  const load = tee && node<b.LoadInfo>(tee.value, b.LoadId);
  if (
    mask === undefined ||
    !tee?.isTee ||
    load?.type !== b.v128 ||
    load.bytes !== 16 ||
    load.offset !== offset ||
    load.isAtomic
  )
    return;
  return { mask, saved: tee.index, ptr: load.ptr };
}

function advance(expr: number, step: number) {
  const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
  const add = set && binary(set.value, b.AddInt32);
  return set &&
    !set.isTee &&
    add &&
    get(add.left) === set.index &&
    constant(add.right) === step
    ? set.index
    : undefined;
}

// Match only the path which continues after packing both vectors. The mixed
// branches may have arbitrary effects and remain in the original loop.
export function packPrefix(
  m: b.Module,
  func: number,
  expr: number,
  placement = "entry",
): number {
  const loop = node<b.LoopInfo>(expr, b.LoopId);
  if (
    !loop ||
    loop.type !== b.none ||
    !func ||
    m.getFeatures() &
      (b.Features.MultiMemory |
        b.Features.Memory64 |
        b.Features.CustomPageSizes)
  )
    return 0;
  const guard = node<b.IfInfo>(loop.body, b.IfId);
  const bound = guard && binary(guard.condition, b.LeSInt32);
  const padded = bound && binary(bound.left, b.AddInt32);
  const next = padded && binary(padded.left, b.AddInt32);
  if (
    !guard ||
    guard.ifFalse ||
    !bound ||
    !padded ||
    !next ||
    constant(next.right) !== 16
  )
    return 0;
  const margin = constant(padded.right);
  const i = get(next.left),
    len = get(bound.right);
  if (
    i === undefined ||
    len === undefined ||
    typeof margin !== "number" ||
    margin < 0 ||
    margin > 65535
  )
    return 0;
  const body = node<b.BlockInfo>(guard.ifTrue, b.BlockId);
  const set = body && node<b.LocalSetInfo>(body.children[0], b.LocalSetId);
  const first = set && node<b.IfInfo>(set.value, b.IfId);
  if (!first) return 0;
  const a = maskedLoad(m, unary(first.condition, b.EqZInt32), 0);
  const second = node<b.IfInfo>(first.ifTrue, b.IfId);
  const c = second && maskedLoad(m, second.condition, 16);
  const work = second && node<b.BlockInfo>(second.ifFalse, b.BlockId);
  if (!a || !c || a.mask !== c.mask || work?.children.length !== 4) return 0;
  const ptr = node<b.LocalSetInfo>(a.ptr, b.LocalSetId);
  const address = ptr && binary(ptr.value, b.AddInt32);
  const scale = address && binary(address.right, b.ShlInt32);
  if (
    !ptr?.isTee ||
    !address ||
    !scale ||
    get(scale.left) !== i ||
    constant(scale.right) !== 1 ||
    get(c.ptr) !== ptr.index
  )
    return 0;
  const src = get(address.left);
  const [write, inc, incOut, resume] = work.children;
  const store = node<b.StoreInfo>(write, b.StoreId);
  const pack = store && binary(store.value, b.NarrowUVecI16x8ToVecI8x16);
  const jump = node<b.BreakInfo>(resume, b.BreakId);
  const out = advance(incOut, 16);
  if (
    src === undefined ||
    out === undefined ||
    store?.bytes !== 16 ||
    store.offset !== 0 ||
    store.isAtomic ||
    get(store.ptr) !== out ||
    !pack ||
    get(pack.left) !== a.saved ||
    get(pack.right) !== c.saved ||
    advance(inc, 16) !== i ||
    !jump ||
    jump.name !== loop.name ||
    jump.condition ||
    jump.value ||
    m.getMemoryInfo().shared ||
    new Set([src, out, len, i, ptr.index, a.saved, c.saved]).size !== 7
  )
    return 0;

  const raw = b as unknown as {
    _BinaryenFunctionAddVar(f: number, t: number): number;
  };
  const lanes = Array.from({ length: 8 }, () =>
    raw._BinaryenFunctionAddVar(func, b.v128),
  );
  const g = (slot: number) => m.local.get(slot, b.i32);
  const v = (n: number) => m.local.get(lanes[n], b.v128);
  const k = (n: number) => m.i32.const(n);
  const pos = () => m.i32.add(g(src), m.i32.shl(g(i), k(1)));
  const remaining = () => m.i32.sub(g(len), g(i));
  const srcStart = () => m.i64.extend_u(pos());
  const dstStart = () => m.i64.extend_u(g(out));
  const bytes = () => m.i64.extend_u(remaining());
  const srcEnd = () =>
    m.i64.add(srcStart(), m.i64.shl(bytes(), m.i64.const(1)));
  const dstEnd = () => m.i64.add(dstStart(), bytes());
  const capacity = () =>
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const hasGroup = () => m.i32.ge_s(remaining(), k(64 + margin));
  const ranges = m.i32.and(
    m.i32.and(
      m.i64.le_u(srcEnd(), capacity()),
      m.i64.le_u(dstEnd(), capacity()),
    ),
    m.i32.or(
      m.i64.le_u(srcEnd(), dstStart()),
      m.i64.le_u(dstEnd(), srcStart()),
    ),
  );
  const combine = (n: number) =>
    m.v128.or(m.v128.or(v(n), v(n + 1)), m.v128.or(v(n + 2), v(n + 3)));
  const group = "as-simd.pack.group",
    done = "as-simd.pack.done";
  const steps = lanes.map((slot, n) =>
    m.local.set(slot, m.v128.load(16 * n, 1, pos())),
  );
  steps.push(
    m.br(
      done,
      m.v128.any_true(
        m.v128.and(m.v128.or(combine(0), combine(4)), m.i16x8.splat(k(a.mask))),
      ),
    ),
  );
  for (let n = 0; n < 4; n++)
    steps.push(
      m.v128.store(
        16 * n,
        1,
        g(out),
        m.i8x16.narrow_i16x8_u(v(2 * n), v(2 * n + 1)),
      ),
    );
  // Preserve the observable state of the last skipped iteration, including
  // temporaries that might be read after exiting the original loop.
  steps.push(
    m.local.set(ptr.index, m.i32.add(pos(), k(96))),
    m.local.set(a.saved, v(6)),
    m.local.set(c.saved, v(7)),
    m.local.set(i, m.i32.add(g(i), k(64))),
    m.local.set(out, m.i32.add(g(out), k(64))),
    m.br(group, hasGroup()),
  );
  const prefix = m.if(
    m.i32.and(
      m.i32.and(m.i32.ge_s(g(i), k(0)), m.i32.ge_s(g(len), g(i))),
      hasGroup(),
    ),
    m.if(ranges, m.block(done, [m.loop(group, m.block(null, steps))])),
  );
  if (placement === "resume" || placement === "spaced") {
    const api = b as unknown as {
      _BinaryenBlockSetChildAt(e: number, index: number, child: number): void;
    };
    let attempt = prefix;
    if (placement === "spaced") {
      // Failed probes on short runs can cost more than packing saves. After
      // each attempt let the original loop process at least 128 more units.
      const nextProbe = raw._BinaryenFunctionAddVar(func, b.i32);
      attempt = m.if(
        m.i32.ge_u(g(i), g(nextProbe)),
        m.block(null, [
          prefix,
          m.local.set(nextProbe, m.i32.add(g(i), k(128))),
        ]),
      );
    }
    api._BinaryenBlockSetChildAt(
      second!.ifFalse,
      3,
      m.block(null, [attempt, resume]),
    );
    return expr;
  }
  return prefix;
}
