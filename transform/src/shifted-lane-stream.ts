import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
export type ShiftedLaneStream = {
  mode: "loads" | "stores" | "both" | "first-input" | "second-input" | "both-inputs" | "late-inputs" | "xor-delta";
  phase: number;
  measured?: boolean;
};

class ReplaceStreamLoad extends ExpressionRewriter {
  constructor(module: b.Module, private readonly replacement: (source: number) => number) {
    super(module);
  }

  apply(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.LoadId) return expr;
    const load = b.getExpressionInfo(expr) as b.LoadInfo;
    return this.replacement((b.getExpressionInfo(load.ptr) as b.LocalGetInfo).index);
  }
}

/** Assemble the original lane windows using aligned, adjacent vectors. */
export function shiftLaneStream(m: b.Module, func: number, value: number, sources: readonly number[], dst: number, count: number,
  label: string, { mode, phase, measured }: ShiftedLaneStream, minBlocks: number): number {
  const unary = sources.length === 1;
  const xorDelta = mode === "xor-delta";
  const late = mode === "late-inputs" || xorDelta;
  const alignedStores = mode === "stores" || mode === "both";
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const c = (n: number) => m.i32.const(n);
  const get = (index: number) => m.local.get(index, b.i32);
  const vec = (index: number) => m.local.get(index, b.v128);
  const alignedInputs = sources.filter((_, i) => unary ? mode !== "stores" :
    late || mode === "both-inputs" || (i === 0 ? mode === "first-input" : mode === "second-input"));
  const previous = new Map(late ? [] : alignedInputs.map(source => [source, slot(b.v128)]));
  const previousOutput = alignedStores ? slot(b.v128) : undefined;
  const previousResult = late ? slot(b.v128) : undefined;
  const output = slot(b.v128);
  const staged = unary || alignedStores ? sources : alignedInputs;
  const inputs = new Map(staged.map(source => [source, Array.from({ length: 4 }, () => slot(b.v128))]));
  const length = slot(b.i64), limit = slot(b.i64);
  const wide = (index: number) => m.i64.extend_u(get(index));
  const end = (index: number) => m.i64.add(wide(index), m.local.get(length, b.i64));
  const fits = (index: number) => m.i64.le_u(end(index), m.local.get(limit, b.i64));
  const phaseOf = (index: number) => m.i32.eq(m.i32.and(get(index), c(15)), c(phase));
  const enough = m.i32.ge_u(get(count), c(minBlocks));
  const phased = measured || alignedStores ? [...alignedInputs, dst] : alignedInputs;
  const checkPhase = phased.map(phaseOf).reduce((left, right) => m.i32.and(left, right));
  const disjoint = sources.map(src => m.i32.or(m.i64.le_u(end(dst), wide(src)), m.i64.le_u(end(src), wide(dst))))
    .reduce((left, right) => m.i32.and(left, right));
  const inputsFit = sources.map(fits).reduce((left, right) => m.i32.and(left, right));
  const guard = m.if(m.i32.and(enough, checkPhase), m.block(null, [
    m.local.set(length, m.i64.shl(wide(count), m.i64.const(4))),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.i32.and(disjoint, m.i32.and(inputsFit, fits(dst))),
  ], b.i32), c(0));

  const inMask = Array.from({ length: 16 }, (_, i) => i + phase);
  const outMask = Array.from({ length: 16 }, (_, i) => i + 16 - phase);
  const aligned = (index: number) => m.i32.sub(get(index), c(phase));
  const advance = (vectors: number) => [
    ...sources.map(src => m.local.set(src, m.i32.add(get(src), c(vectors * 16)))),
    m.local.set(dst, m.i32.add(get(dst), c(vectors * 16))),
    m.local.set(count, m.i32.sub(get(count), c(vectors))),
  ];
  const map = (input: (source: number) => number) => new ReplaceStreamLoad(m, input).apply(value);
  const load = (source: number, offset: number) => m.v128.load(offset, 1, get(source));
  const combine = (result: number, offset: number) => xorDelta ? m.v128.xor(result, load(dst, offset)) : result;
  const alignedLoad = (source: number, offset: number) => m.v128.load(offset, 16, aligned(source));
  const loads = (vectors: number) => staged.flatMap(source => inputs.get(source)!.slice(0, vectors)
    .map((index, i) => m.local.set(index, late || previous.has(source) ? alignedLoad(source, (i + 1) * 16) : load(source, i * 16)))
    .reverse());
  const retain = (last: number) => [...previous].map(([source, prior]) => m.local.set(prior, vec(inputs.get(source)![last])));
  const mapVector = (i: number) => {
    const offset = i * 16;
    // The matched lane-local operation commutes with shifting by whole lanes.
    // Retain one aligned result and shuffle it with the next result.
    if (previousResult !== undefined) return [
      m.local.set(output, map(source => vec(inputs.get(source)![i]))),
      m.v128.store(offset, 1, get(dst), combine(m.i8x16.shuffle(vec(previousResult), vec(output), inMask), offset)),
      m.local.set(previousResult, vec(output)),
    ];
    const result = map(source => {
      const words = inputs.get(source);
      if (!words) return load(source, offset);
      const prior = previous.get(source);
      return prior === undefined ? vec(words[i]) : m.i8x16.shuffle(vec(i === 0 ? prior : words[i - 1]), vec(words[i]), inMask);
    });
    if (previousOutput === undefined) return [m.v128.store(offset, 1, get(dst), result)];
    return [m.local.set(output, result),
      m.v128.store(offset, 16, aligned(dst), m.i8x16.shuffle(vec(previousOutput), vec(output), outMask)),
      m.local.set(previousOutput, vec(output))];
  };

  const start = previousOutput === undefined ? [] : [
    m.local.set(previousOutput, map(source => load(source, 0))),
    m.v128.store(0, 1, get(dst), vec(previousOutput)), ...advance(1),
  ];
  for (const [source, prior] of previous) start.push(m.local.set(prior, alignedLoad(source, 0)));
  if (previousResult !== undefined) start.push(m.local.set(previousResult, map(source => alignedLoad(source, 0))));
  const group = label + "-shifted-windows";
  const tail = label + "-shifted-tail";
  const groupsRemain = () => m.i32.gt_u(get(count), c(4));
  const moreThanOne = () => m.i32.gt_u(get(count), c(1));
  const last = () => combine(map(source => load(source, 0)), 0);
  const finish = previousOutput === undefined ? [m.v128.store(0, 1, get(dst), last())] : [
    m.local.set(output, last()),
    m.v128.store(0, 16, aligned(dst), m.i8x16.shuffle(vec(previousOutput), vec(output), outMask)),
    // Complete the final phase bytes without reading past the original input.
    m.v128.store(0, 1, get(dst), vec(output)),
  ];
  return m.if(guard, m.block(null, [
    ...start,
    m.loop(group, m.block(null, [
      ...loads(4), ...[0, 1, 2, 3].flatMap(mapVector), ...retain(3),
      ...advance(4), m.br(group, groupsRemain()),
    ])),
    m.if(moreThanOne(), m.loop(tail, m.block(null, [
      ...loads(1), ...mapVector(0), ...retain(0),
      ...advance(1), m.br(tail, moreThanOne()),
    ]))),
    ...finish, ...advance(1),
  ]));
}
