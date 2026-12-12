import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";

function info<T extends b.ExpressionInfo>(expr: number, kind: number): T | undefined {
  if (!expr || b.getExpressionId(expr) !== kind) return;
  return b.getExpressionInfo(expr) as T;
}

function decrement(expr: number, index: number, amount: number): boolean {
  const dec = binary(expr, b.SubInt32);
  return !!dec && local(dec.left) === index && constant(dec.right, amount);
}

function postDecrement(header: b.BlockInfo, guard: b.IfInfo) {
  if (header.children.length !== 2) return;
  const write = info<b.LocalSetInfo>(header.children[0], b.LocalSetId);
  if (!write || write.isTee) return;
  const dec = binary(write.value, b.SubInt32);
  if (!dec || !constant(dec.right, 1)) return;
  const saved = info<b.LocalSetInfo>(dec.left, b.LocalSetId);
  if (!saved?.isTee || saved.index === write.index || local(saved.value) !== write.index ||
      local(guard.condition) !== saved.index) return;
  return { count: write.index, saved: saved.index };
}

function indexedAddress(ptr: number, matchesOffset: (expr: number) => boolean) {
  const sum = binary(ptr, b.AddInt32);
  if (!sum) return;
  const left = local(sum.left);
  if (left !== undefined && matchesOffset(sum.right)) return { base: left, offset: sum.right };
  const right = local(sum.right);
  if (right !== undefined && matchesOffset(sum.left)) return { base: right, offset: sum.left };
  return undefined;
}

function shiftedCount(expr: number, count: number, post: boolean): boolean {
  const shift = binary(expr, b.ShlInt32);
  if (!shift || !constant(shift.right, 4)) return false;
  if (post) return local(shift.left) === count;
  const tee = info<b.LocalSetInfo>(shift.left, b.LocalSetId);
  return !!tee?.isTee && tee.index === count && decrement(tee.value, count, 1);
}

function cursor(ptr: number) {
  const tee = info<b.LocalSetInfo>(ptr, b.LocalSetId);
  if (tee?.isTee && decrement(tee.value, tee.index, 16)) return tee.index;
  return undefined;
}

function filledByte(m: b.Module, expr: number, writes: Set<number>): number | undefined {
  const value = info<b.ConstInfo>(expr, b.ConstId)?.value;
  if (Array.isArray(value) && value.every(byte => byte === value[0])) return m.i32.const(value[0]);
  const splat = info<b.UnaryInfo>(expr, b.UnaryId);
  if (splat?.op !== b.SplatVecI8x16) return;
  const source = local(splat.value);
  if (source !== undefined ? !writes.has(source) : b.getExpressionId(splat.value) === b.ConstId)
    return m.copyExpression(splat.value);
  return undefined;
}

/** Fold a backward sequence only when its reads agree with memmove. */
export function bulkReverseVectorMemory(m: b.Module, expr: number): number {
  if (!(m.getFeatures() & b.Features.BulkMemory) ||
      (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) ||
      !m.hasMemory() || m.getMemoryInfo().shared) return expr;
  const loop = info<b.LoopInfo>(expr, b.LoopId);
  if (!loop || loop.type !== b.none) return expr;
  const header = info<b.BlockInfo>(loop.body, b.BlockId);
  const guard = info<b.IfInfo>(header?.children[1] ?? loop.body, b.IfId);
  if (!guard || guard.ifFalse) return expr;
  const post = header && postDecrement(header, guard);
  if (header && !post) return expr;
  const nonzero = !post && binary(guard.condition, b.NeInt32);
  const count = post?.count ??
    (nonzero && constant(nonzero.right, 0) ? local(nonzero.left) : local(guard.condition));
  if (count === undefined) return expr;

  const work = info<b.BlockInfo>(guard.ifTrue, b.BlockId);
  if (work?.children.length !== 2) return expr;
  const [write, jump] = work.children;
  const back = info<b.BreakInfo>(jump, b.BreakId);
  const store = info<b.StoreInfo>(write, b.StoreId);
  if (!back || back.name !== loop.name || back.condition || back.value ||
      !store || store.bytes !== 16 || store.offset || store.isAtomic) return expr;
  const load = info<b.LoadInfo>(store.value, b.LoadId);
  if (load && (load.bytes !== 16 || load.offset || load.isAtomic)) return expr;

  const index = indexedAddress(store.ptr, offset => {
    const tee = info<b.LocalSetInfo>(offset, b.LocalSetId);
    return shiftedCount(tee?.isTee ? tee.value : offset, count, !!post);
  });
  let dst: number | undefined, src: number | undefined, tmp: number | undefined;
  if (index) {
    dst = index.base;
    const tee = info<b.LocalSetInfo>(index.offset, b.LocalSetId);
    if (tee?.isTee) tmp = tee.index;
    if (load) {
      const address = indexedAddress(load.ptr, offset =>
        (tmp !== undefined && local(offset) === tmp) || shiftedCount(offset, count, true));
      if (!address) return expr;
      src = address.base;
    }
  } else if (post) {
    dst = cursor(store.ptr);
    if (load) {
      src = cursor(load.ptr);
      if (src === undefined || src === dst) return expr;
    }
  }
  const writes = new Set<number>(post ? [count, post.saved] : [count]);
  if (tmp !== undefined) {
    if (writes.has(tmp)) return expr;
    writes.add(tmp);
  }
  if (dst === undefined || writes.has(dst) || (src !== undefined && writes.has(src))) return expr;
  const i = m.i32, w = m.i64;
  const get = (slot: number) => m.local.get(slot, b.i32);
  const length = () => i.shl(get(count), i.const(4));
  const start = (slot: number) => index ? get(slot) : i.sub(get(slot), length());
  const limit = () => w.shl(w.extend_u(m.memory.size()), w.const(16));
  const fits = (slot: number) => index
    ? w.le_u(w.add(w.extend_u(get(slot)), w.extend_u(length())), limit())
    : i.and(i.ge_u(get(slot), length()), w.le_u(w.extend_u(get(slot)), limit()));
  let valid = fits(dst);
  let bulk: number;
  if (src !== undefined) {
    valid = i.and(valid, i.and(fits(src), i.or(
      i.ge_u(start(dst), start(src)),
      i.ge_u(i.sub(start(src), start(dst)), length()),
    )));
    bulk = m.memory.copy(start(dst), start(src), length());
  } else {
    if (!index) writes.add(dst);
    const byte = filledByte(m, store.value, writes);
    if (byte === undefined) return expr;
    bulk = m.memory.fill(start(dst), byte, length());
  }
  const updates = index ? (tmp === undefined ? [] : [m.local.set(tmp, i.const(0))]) :
    [m.local.set(dst, start(dst)), ...(src === undefined ? [] : [m.local.set(src, start(src))])];
  const eligible = i.and(i.ge_u(get(count), i.const(64)), i.le_u(get(count), i.const(0x0fffffff)));
  // Let the original loop perform its final condition check and any final
  // post-decrement, with every address and temporary at its original value.
  return m.block(null, [
    m.if(m.if(eligible, valid, i.const(0)), m.block(null, [bulk, ...updates, m.local.set(count, i.const(0))])),
    expr,
  ]);
}
