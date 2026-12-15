import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
export type ShiftedLaneStream = { mode: "loads" | "stores" | "both"; phase: number; measured?: boolean };

class ReplaceStreamLoad extends ExpressionRewriter {
  constructor(module: b.Module, private readonly replacement: number) {
    super(module);
  }

  apply(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    return b.getExpressionId(expr) === b.LoadId ? this.replacement : expr;
  }
}

/** Assemble the original lane windows using aligned, adjacent vectors. */
export function shiftLaneStream(m: b.Module, func: number, value: number, src: number, dst: number, count: number,
  label: string, { mode, phase, measured }: ShiftedLaneStream, minBlocks: number): number {
  const alignedLoads = mode !== "stores", alignedStores = mode !== "loads";
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const c = (n: number) => m.i32.const(n);
  const get = (index: number) => m.local.get(index, b.i32);
  const vec = (index: number) => m.local.get(index, b.v128);
  const previousInput = alignedLoads ? slot(b.v128) : undefined;
  const previousOutput = alignedStores ? slot(b.v128) : undefined;
  const output = slot(b.v128);
  const inputs = Array.from({ length: 4 }, () => slot(b.v128));
  const length = slot(b.i64), limit = slot(b.i64);
  const wide = (index: number) => m.i64.extend_u(get(index));
  const end = (index: number) => m.i64.add(wide(index), m.local.get(length, b.i64));
  const fits = (index: number) => m.i64.le_u(end(index), m.local.get(limit, b.i64));
  const phaseOf = (index: number) => m.i32.eq(m.i32.and(get(index), c(15)), c(phase));
  const enough = m.i32.ge_u(get(count), c(minBlocks));
  const checkPhase = measured || alignedLoads && alignedStores ? m.i32.and(phaseOf(src), phaseOf(dst)) :
    phaseOf(alignedLoads ? src : dst);
  const disjoint = m.i32.or(m.i64.le_u(end(dst), wide(src)), m.i64.le_u(end(src), wide(dst)));
  const guard = m.if(m.i32.and(enough, checkPhase), m.block(null, [
    m.local.set(length, m.i64.shl(wide(count), m.i64.const(4))),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.i32.and(disjoint, m.i32.and(fits(src), fits(dst))),
  ], b.i32), c(0));

  const inMask = Array.from({ length: 16 }, (_, i) => i + phase);
  const outMask = Array.from({ length: 16 }, (_, i) => i + 16 - phase);
  const aligned = (index: number) => m.i32.sub(get(index), c(phase));
  const advance = (vectors: number) => [
    m.local.set(src, m.i32.add(get(src), c(vectors * 16))),
    m.local.set(dst, m.i32.add(get(dst), c(vectors * 16))),
    m.local.set(count, m.i32.sub(get(count), c(vectors))),
  ];
  const map = (input: number) => new ReplaceStreamLoad(m, input).apply(value);
  const load = (offset: number) => alignedLoads
    ? m.v128.load(offset + 16, 16, aligned(src)) : m.v128.load(offset, 1, get(src));
  const mapVector = (offset: number, rawInput: number, low?: number) => {
    const input = low === undefined ? vec(rawInput) : m.i8x16.shuffle(vec(low), vec(rawInput), inMask);
    if (previousOutput === undefined) return [m.v128.store(offset, 1, get(dst), map(input))];
    return [m.local.set(output, map(input)),
      m.v128.store(offset, 16, aligned(dst), m.i8x16.shuffle(vec(previousOutput), vec(output), outMask)),
      m.local.set(previousOutput, vec(output))];
  };

  const start = previousOutput === undefined ? [] : [
    m.local.set(previousOutput, map(m.v128.load(0, 1, get(src)))),
    m.v128.store(0, 1, get(dst), vec(previousOutput)), ...advance(1),
  ];
  if (previousInput !== undefined) start.push(m.local.set(previousInput, m.v128.load(0, 16, aligned(src))));
  const group = label + "-shifted-windows";
  const tail = label + "-shifted-tail";
  const groupsRemain = () => m.i32.gt_u(get(count), c(4));
  const moreThanOne = () => m.i32.gt_u(get(count), c(1));
  const current = inputs[0];
  const last = () => map(m.v128.load(0, 1, get(src)));
  const finish = previousOutput === undefined ? [m.v128.store(0, 1, get(dst), last())] : [
    m.local.set(output, last()),
    m.v128.store(0, 16, aligned(dst), m.i8x16.shuffle(vec(previousOutput), vec(output), outMask)),
    // Complete the final phase bytes without reading past the original input.
    m.v128.store(0, 1, get(dst), vec(output)),
  ];
  return m.if(guard, m.block(null, [
    ...start,
    m.loop(group, m.block(null, [
      ...inputs.map((index, i) => m.local.set(index, load(i * 16))).reverse(),
      ...inputs.flatMap((index, i) => mapVector(i * 16, index,
        i === 0 ? previousInput : alignedLoads ? inputs[i - 1] : undefined)),
      ...(previousInput === undefined ? [] : [m.local.set(previousInput, vec(inputs[3]))]),
      ...advance(4), m.br(group, groupsRemain()),
    ])),
    m.if(moreThanOne(), m.loop(tail, m.block(null, [
      m.local.set(current, load(0)), ...mapVector(0, current, previousInput),
      ...(previousInput === undefined ? [] : [m.local.set(previousInput, vec(current))]),
      ...advance(1), m.br(tail, moreThanOne()),
    ]))),
    ...finish, ...advance(1),
  ]));
}
