import b from "assemblyscript/binaryen";
import { binary, byteLoop, load, local } from "./byte-loop.js";

// For each 16 bytes, b gains 16 times the preceding a plus a dot product
// with weights 16..1. Independent lane sums may wrap modulo 2^32.
export function foldWeightedBytes(
  m: b.Module,
  func: number,
  expr: number,
): number {
  const parsed = byteLoop(expr);
  if (
    !parsed ||
    !(m.getFeatures() & b.Features.SIMD128) ||
    !m.hasMemory() ||
    m.getMemoryInfo().shared ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)
  )
    return expr;
  const { pointer, end, loop, updates } = parsed;
  const last = b.getExpressionInfo(
    updates[updates.length - 1],
  ) as b.LocalSetInfo;
  if (last.id !== b.LocalSetId || last.isTee) return expr;
  const total = last.index,
    outer = binary(last.value, b.AddInt32);
  if (!outer) return expr;
  const operand =
    local(outer.left) === total
      ? outer.right
      : local(outer.right) === total
        ? outer.left
        : 0;
  if (!operand) return expr;
  const first = b.getExpressionInfo(
    updates.length === 2 ? updates[0] : operand,
  ) as b.LocalSetInfo;
  if (
    first.id !== b.LocalSetId ||
    (updates.length === 1) !== !!first.isTee ||
    (updates.length === 2 && local(operand) !== first.index)
  )
    return expr;
  const sum = first.index,
    add = binary(first.value, b.AddInt32);
  if (!add || new Set([sum, total, pointer, end]).size !== 4) return expr;
  const byte =
    local(add.left) === sum
      ? load(add.right, 1)
      : local(add.right) === sum
        ? load(add.left, 1)
        : undefined;
  if (!byte || local(byte.ptr) !== pointer) return expr;

  const raw = b as unknown as {
    _BinaryenFunctionAddVar(f: number, t: number): number;
  };
  const slot = (t: number) => raw._BinaryenFunctionAddVar(func, t);
  const v = (n: number) => m.local.get(n, b.v128),
    g = (n: number) => m.local.get(n, b.i32);
  const set = m.local.set,
    i = m.i32,
    w = m.i32x4,
    c = i.const;
  const input = slot(b.v128),
    sums = slot(b.v128),
    prior = slot(b.v128),
    weights = slot(b.v128),
    start = slot(b.i32);
  const coeff = (n: number) =>
    m.v128.const(
      Array.from({ length: 16 }, (_, j) => (j % 2 ? 0 : n - (j >> 1))),
    );
  const zero = () => m.v128.const(Array(16).fill(0));
  const hsum = (n: number) =>
    i.add(
      i.add(w.extract_lane(v(n), 0), w.extract_lane(v(n), 1)),
      i.add(w.extract_lane(v(n), 2), w.extract_lane(v(n), 3)),
    );
  const weighted = w.add(
    w.dot_i16x8_s(m.i16x8.extend_low_i8x16_u(v(input)), coeff(16)),
    w.dot_i16x8_s(m.i16x8.extend_high_i8x16_u(v(input)), coeff(8)),
  );
  const label = loop.name + ".as-simd-weighted";
  const remain = () => i.sub(g(end), g(pointer));
  const fast = m.block(null, [
    set(start, g(pointer)),
    set(sums, zero()),
    set(prior, zero()),
    set(weights, zero()),
    m.loop(
      label,
      m.block(null, [
        set(input, m.v128.load(0, 1, g(pointer))),
        set(prior, w.add(v(prior), v(sums))),
        set(
          sums,
          w.add(
            v(sums),
            w.extadd_pairwise_i16x8_u(
              m.i16x8.extadd_pairwise_i8x16_u(v(input)),
            ),
          ),
        ),
        set(weights, w.add(v(weights), weighted)),
        set(pointer, i.add(g(pointer), c(16))),
        m.br(label, i.ge_u(remain(), c(16))),
      ]),
    ),
    set(weights, w.add(v(weights), w.shl(v(prior), c(4)))),
    set(
      total,
      i.add(
        g(total),
        i.add(i.mul(i.sub(g(pointer), g(start)), g(sum)), hsum(weights)),
      ),
    ),
    set(sum, i.add(g(sum), hsum(sums))),
  ]);
  // A fault is unobservable except as a trap: the loop only writes locals.
  return m.block(null, [
    m.if(i.and(i.lt_u(g(pointer), g(end)), i.ge_u(remain(), c(16))), fast),
    expr,
  ]);
}
