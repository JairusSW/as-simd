import b from "assemblyscript/binaryen";

type Lane = "i8x16" | "i16x8" | "i32x4";
type Extrema = { lane: Lane; opposite: number; signed: boolean; minimum: boolean };
const extrema = new Map<number, Extrema>();
for (const [lane, pairS, pairU] of [
  ["i8x16", [b.MinSVecI8x16, b.MaxSVecI8x16], [b.MinUVecI8x16, b.MaxUVecI8x16]],
  ["i16x8", [b.MinSVecI16x8, b.MaxSVecI16x8], [b.MinUVecI16x8, b.MaxUVecI16x8]],
  ["i32x4", [b.MinSVecI32x4, b.MaxSVecI32x4], [b.MinUVecI32x4, b.MaxUVecI32x4]],
] as const) {
  for (const [signed, [min, max]] of [[true, pairS], [false, pairU]] as const) {
    extrema.set(min, { lane, opposite: max, signed, minimum: true });
    extrema.set(max, { lane, opposite: min, signed, minimum: false });
  }
}
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

function splitThree(expr: number, op: number): number[] | undefined {
  const parts: number[] = [];
  function walk(value: number, depth: number): void {
    if (depth <= 2 && b.getExpressionId(value) === b.BinaryId) {
      const pair = b.getExpressionInfo(value) as b.BinaryInfo;
      if (pair.op === op) {
        walk(pair.left, depth + 1);
        walk(pair.right, depth + 1);
        return;
      }
    }
    parts.push(value);
  }
  walk(expr, 0);
  return parts.length === 3 ? parts : undefined;
}

function stableInput(expr: number, memory: boolean): string | undefined {
  const info = b.getExpressionInfo(expr);
  if (info.id === b.LocalGetId && info.type === b.v128)
    return `v${(info as b.LocalGetInfo).index}`;
  if (info.id !== b.LoadId || !memory) return;
  const load = info as b.LoadInfo;
  if (load.type !== b.v128 || load.bytes !== 16 || load.isAtomic ||
      b.getExpressionId(load.ptr) !== b.LocalGetId) return;
  return `p${(b.getExpressionInfo(load.ptr) as b.LocalGetInfo).index}+${load.offset >>> 0}`;
}

/** Factor the common input of three opposite extrema, then distribute the
 * middle pair over its two neighbors. The five source values remain live. */
export function fuseMorphologyStages(m: b.Module, func: number, expr: number, stableMemory: boolean): number {
  const { op } = b.getExpressionInfo(expr) as b.BinaryInfo;
  const kind = extrema.get(op);
  if (!kind) return expr;
  const parts = splitThree(expr, op);
  if (!parts) return expr;
  const inputs = new Map<string, number>();
  const reads = new Set<number>();
  const bindings = new Map<number, string>();
  const order: { key: string; value: number; write?: number }[] = [];
  const groups: Set<string>[] = [];
  for (const part of parts) {
    const leaves = splitThree(part, kind.opposite);
    if (!leaves) return expr;
    const group = new Set<string>();
    for (const leaf of leaves) {
      const info = b.getExpressionInfo(leaf);
      const tee = info.id === b.LocalSetId && info.type === b.v128 ? info as b.LocalSetInfo : undefined;
      if (tee && (!tee.isTee || bindings.has(tee.index))) return expr;
      const value = tee?.value ?? leaf;
      const source = b.getExpressionInfo(value);
      const local = source.id === b.LocalGetId ? (source as b.LocalGetInfo).index : undefined;
      if (local !== undefined) reads.add(local);
      const key = (local === undefined ? undefined : bindings.get(local)) ?? stableInput(value, stableMemory);
      if (key === undefined) return expr;
      if (tee) {
        if (reads.has(tee.index)) return expr;
        bindings.set(tee.index, key);
      }
      if (!inputs.has(key)) inputs.set(key, value);
      order.push({ key, value, write: tee?.index });
      group.add(key);
    }
    if (group.size !== 3) return expr;
    groups.push(group);
  }
  if (inputs.size !== 5) return expr;
  const center = [...groups[0]].find(key => groups[1].has(key) && groups[2].has(key));
  if (center === undefined) return expr;
  for (const group of groups) group.delete(center);
  // The two edge pairs are disjoint. The third pair has one member of each.
  const edges = groups.findIndex((group, i) => [...group].every(key => !groups[(i + 1) % 3].has(key)));
  if (edges < 0) return expr;
  const left = groups[edges], right = groups[(edges + 1) % 3], middle = groups[(edges + 2) % 3];
  const [a, bKey] = [...left].sort((x, y) => Number(middle.has(x)) - Number(middle.has(y)));
  const [e, d] = [...right].sort((x, y) => Number(middle.has(x)) - Number(middle.has(y)));
  if (!middle.has(bKey) || !middle.has(d)) return expr;

  const lane = m[kind.lane];
  const min = kind.signed ? lane.min_s : lane.min_u;
  const max = kind.signed ? lane.max_s : lane.max_u;
  const outer = kind.minimum ? min : max;
  const inner = kind.minimum ? max : min;
  const prefix: number[] = [];
  if (bindings.size) {
    // Binaryen may materialize shared inputs as tees. Retain each original
    // assignment and capture the current input before changing tree order.
    inputs.clear();
    for (const { key, value, write } of order) {
      const prior = inputs.get(key);
      if (write !== undefined) {
        prefix.push(m.local.set(write, prior ? m.copyExpression(prior) : value));
        if (!prior) inputs.set(key, m.local.get(write, b.v128));
      } else if (!prior) {
        if (b.getExpressionId(value) === b.LocalGetId) {
          inputs.set(key, value);
        } else {
          const slot = raw._BinaryenFunctionAddVar(func, b.v128);
          prefix.push(m.local.set(slot, value));
          inputs.set(key, m.local.get(slot, b.v128));
        }
      }
    }
  }
  const ref = (key: string) => m.copyExpression(inputs.get(key)!);
  const dValue = ref(d);
  let pivot = dValue, repeated = m.copyExpression(dValue);
  if (b.getExpressionId(dValue) !== b.LocalGetId) {
    const slot = raw._BinaryenFunctionAddVar(func, b.v128);
    pivot = m.local.tee(slot, dValue, b.v128);
    repeated = m.local.get(slot, b.v128);
  }
  // For dilation then erosion, this is max(max(c,min(a,d)),min(b,max(d,e))).
  // Swapping min and max gives the erosion-then-dilation form.
  const fused = inner(inner(ref(center), outer(ref(a), pivot)), outer(ref(bKey), inner(repeated, ref(e))));
  return prefix.length ? m.block(null, [...prefix, fused], b.v128) : fused;
}
