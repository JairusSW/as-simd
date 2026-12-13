import b from "assemblyscript/binaryen";
import { binary, constant, load, local } from "./byte-loop.js";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}
function body(expr: number, relation: number, size: number) {
  const loop = as<b.LoopInfo>(expr, b.LoopId);
  const guard = loop && as<b.IfInfo>(loop.body, b.IfId);
  if (!loop || !guard || guard.ifFalse) return;
  const test = binary(guard.condition, relation);
  const items = as<b.BlockInfo>(guard.ifTrue, b.BlockId)?.children;
  if (!test || items?.length !== size) return;
  const back = as<b.BreakInfo>(items[size - 1], b.BreakId);
  if (!back || back.name !== loop.name || back.value || back.condition) return;
  return { label: loop.name, test, items };
}
function assignment(expr: number, tee = false) {
  const set = as<b.LocalSetInfo>(expr, b.LocalSetId);
  return set && !!set.isTee === tee ? set : undefined;
}
function step(expr: number, index: number, amount: number) {
  const set = assignment(expr);
  const add = set && binary(set.value, b.AddInt32);
  return set?.index === index && add && local(add.left) === index && constant(add.right, amount);
}

function sampleLoop(expr: number) {
  const loop = body(expr, b.LtUInt32, 5);
  if (!loop) return;
  const index = local(loop.test.left), end = local(loop.test.right);
  if (index === undefined || end === undefined || !step(loop.items[3], index, 1)) return;
  const acc = assignment(loop.items[0]), held = assignment(loop.items[1]);
  const join = acc && binary(acc.value, b.OrInt32);
  const append = join && binary(join.left, b.ShlInt32);
  const sample = join && binary(join.right, b.ShrUInt32);
  if (!acc || !held || !append || !sample || local(append.left) !== acc.index) return;
  const width = local(append.right), discard = local(sample.right);
  const bump = binary(held.value, b.AddInt32);
  if (width === undefined || discard === undefined || !bump ||
      local(bump.left) !== held.index || local(bump.right) !== width) return;
  const read = load(sample.left, 2);
  const address = read && binary(read.ptr, b.AddInt32);
  const scale = address && binary(address.right, b.MulInt32);
  const src = address && local(address.left);
  if (src === undefined || !scale || !constant(scale.left, 2) || local(scale.right) !== index) return;

  const drain = body(loop.items[2], b.GeUInt32, 3);
  if (!drain || local(drain.test.left) !== held.index || !constant(drain.test.right, 8)) return;
  const advance = assignment(drain.items[0]);
  const next = advance && binary(advance.value, b.AddInt32);
  const save = next && assignment(next.left, true);
  const store = as<b.StoreInfo>(drain.items[1], b.StoreId);
  if (!advance || !next || !save || local(save.value) !== advance.index || !constant(next.right, 1) ||
      !store || store.isAtomic || store.bytes !== 1 || store.offset || local(store.ptr) !== save.index) return;
  const emit = binary(store.value, b.ShrUInt32);
  const left = emit && assignment(emit.right, true);
  const drop = left && binary(left.value, b.SubInt32);
  if (!emit || local(emit.left) !== acc.index || left?.index !== held.index ||
      !drop || local(drop.left) !== held.index || !constant(drop.right, 8)) return;
  const dst = advance.index, savedDst = save.index;
  if (new Set([index, end, acc.index, held.index, width, discard, src, dst, savedDst]).size !== 9) return;
  return { label: loop.label, index, end, acc: acc.index, held: held.index, width, discard, src, dst, savedDst };
}

/** Pack eight 12-bit samples while the bit writer is four bits into a byte. */
export class PackedSamples extends ExpressionRewriter {
  rewrites = 0;
  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.LoopId) return expr;
    const loop = sampleLoop(expr);
    if (!loop) return expr;
    const { index, end, acc, held, width, discard, src, dst, savedDst } = loop;
    const m = this.module, { i32: i, i64: w, i32x4: lanes, v128: v } = m;
    const get = (n: number) => m.local.get(n, b.i32);
    const slot = (type: number) => raw._BinaryenFunctionAddVar(this.currentFunction, type);
    const previous = slot(b.v128), input = slot(b.v128), output = slot(b.v128);
    const vec = (n: number) => m.local.get(n, b.v128);
    const set = m.local.set, c = i.const, k = w.const;
    const count = () => i.sub(get(end), get(index));
    const start = () => w.add(w.extend_u(get(src)), w.shl(w.extend_u(get(index)), k(1)));
    const limit = () => w.add(w.extend_u(get(src)), w.shl(w.extend_u(get(end)), k(1)));
    const outEnd = () => w.add(w.extend_u(get(dst)), w.shr_u(w.add(w.mul(w.extend_u(count()), k(12)), k(4)), k(3)));
    const memory = () => w.shl(w.extend_u(m.memory.size()), k(16));
    const range = [
      i.lt_u(get(index), get(end)), i.ge_u(count(), c(16)), i.eq(get(held), c(4)),
      i.eq(get(discard), c(4)), i.eq(get(width), c(12)),
    ].reduce(i.and);
    const safe = [
      w.le_u(limit(), memory()), w.lt_u(outEnd(), k(0x100000000n)), w.le_u(outEnd(), memory()),
      i.or(w.le_u(outEnd(), start()), w.le_u(limit(), w.extend_u(get(dst)))),
    ].reduce(i.and);

    // The previous pair supplies the low nibble of its second sample.
    // Each 32-bit lane holds the resulting three output bytes before reversal.
    const prior = m.i8x16.shuffle(vec(previous), vec(input),
      [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]);
    const carry = v.and(prior, lanes.splat(c(0x00f00000)));
    const even = lanes.shl(v.and(vec(input), lanes.splat(c(0x0000fff0))), c(4));
    const pair = v.or(v.or(even, carry), lanes.shr_u(vec(input), c(24)));
    const packed = slot(b.v128);
    const label = loop.label + ".as-simd-pack12";
    const fast = m.block(null, [
      set(previous, lanes.splat(i.shl(get(acc), c(20)))),
      m.loop(label, m.block(null, [
        set(input, v.load(0, 1, i.add(get(src), i.shl(get(index), c(1))))),
        set(packed, pair),
        set(output, m.i8x16.shuffle(vec(packed), vec(packed), [2, 1, 0, 6, 5, 4, 10, 9, 8, 14, 13, 12, 0, 0, 0, 0])),
        v.store64_lane(0, 1, 0, get(dst), vec(output)),
        v.store32_lane(8, 1, 2, get(dst), vec(output)),
        set(previous, vec(input)),
        set(index, i.add(get(index), c(8))),
        set(dst, i.add(get(dst), c(12))),
        m.br(label, i.ge_u(count(), c(8))),
      ])),
      // The original store saves its last address and retains the whole
      // accumulator, even though the typical tail only uses four bits.
      set(savedDst, i.sub(get(dst), c(1))),
      set(acc, i.or(i.shl(i.shr_u(lanes.extract_lane(vec(previous), 2), c(20)), c(24)),
        i.or(i.shl(i.and(lanes.extract_lane(vec(previous), 3), c(0xfff0)), c(8)),
          i.shr_u(lanes.extract_lane(vec(previous), 3), c(20))))),
    ]);
    this.rewrites++;
    return m.block(null, [m.if(range, m.if(safe, fast)), expr]);
  }
}
