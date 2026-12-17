import { CallExpression, type Expression } from "assemblyscript/dist/assemblyscript.js";
import { wordBiasLiteral } from "./word-saturated-threshold.js";

type Halves = [bigint, bigint];

export type WordMaskTest = {
  width: number;
  keep: Halves;
  expected: Halves;
  pattern: number;
  changedBit: number;
};

export type WordMaskPredicate = {
  test: WordMaskTest;
  operands: Expression[];
  guards?: { lanes: Halves; sign: Halves; bias: Halves };
};

export function selectedMaskPredicate(test: WordMaskTest, expr: Expression,
  lane: (call: CallExpression) => string | undefined,
): WordMaskPredicate | undefined {
  if (!(expr instanceof CallExpression) || expr.args.length !== 2) return;
  const compare = /^(eq|ne|lt|le|gt|ge)<([iu])(8|16|32|64)>$/.exec(lane(expr) ?? "");
  const width = test.width;
  if (!compare || Number(compare[3]) !== width) return;
  let [, relation, kind] = compare;
  const keep: Halves = [0n, 0n], expected: Halves = [0n, 0n];
  const lanes: Halves = [0n, 0n], sign: Halves = [0n, 0n], bias: Halves = [0n, 0n];
  const laneMask = (1n << BigInt(width)) - 1n;
  const equality = relation === "eq" || relation === "ne";
  let [input, bound] = expr.args;
  let limit = 0n;
  if (equality) {
    const wantsEqual = test.keep.every((word, i) => test.expected[i] === (relation === "eq" ? word : 0n));
    if (!wantsEqual) return;
  } else {
    // Keep each comparison's carry in the unobserved lane above it.
    // A carry out of either word, or into another selected lane, is unusable.
    if (width === 64 || test.keep.some(word => (word >> 63n) || (word & (word << BigInt(width))))) return;
    let literal = wordBiasLiteral(bound, width, lane);
    if (literal === undefined) {
      [bound, input] = expr.args;
      literal = wordBiasLiteral(bound, width, lane);
      relation = { lt: "gt", le: "ge", ge: "le", gt: "lt" }[relation]!;
    }
    if (literal === undefined) return;
    const signBit = kind === "i" ? 1n << BigInt(width - 1) : 0n;
    limit = BigInt.asUintN(width, BigInt(literal)) ^ signBit;
    if (relation === "gt" || relation === "le") ++limit;
    if (limit <= 0n || limit > laneMask) return;
  }
  for (const half of [0, 1] as const) {
    for (let bit = 0; bit < 64; bit += width) {
      const shift = BigInt(bit);
      const top = 1n << BigInt(bit + width - 1);
      if (!(test.keep[half] & top)) continue;
      if (equality) {
        keep[half] |= laneMask << shift;
      } else {
        const guard = top << 1n;
        keep[half] |= guard;
        if (Boolean(test.expected[half] & top) !== (relation === "lt" || relation === "le")) expected[half] |= guard;
        lanes[half] |= laneMask << shift;
        if (kind === "i") sign[half] |= top;
        bias[half] |= (laneMask + 1n - limit) << shift;
      }
    }
  }
  if (equality && width <= 32) {
    let [value, splat] = expr.args;
    let literal = wordBiasLiteral(splat, width, lane);
    if (literal === undefined) {
      [splat, value] = expr.args;
      literal = wordBiasLiteral(splat, width, lane);
    }
    if (literal !== undefined) {
      const laneBits = BigInt.asUintN(width, BigInt(literal));
      const repeated = laneBits * (0xffffffffffffffffn / laneMask);
      expected[0] = repeated & keep[0];
      expected[1] = repeated & keep[1];
      return { test: { ...test, keep, expected }, operands: [value] };
    }
  }
  return {
    test: { ...test, keep, expected },
    operands: equality ? expr.args : [input],
    guards: equality ? undefined : { lanes, sign, bias },
  };
}

export function wordMaskPredicateHalf(plan: WordMaskPredicate, a: string, b: string, half: 0 | 1): string {
  const guards = plan.guards;
  if (!guards) return plan.operands.length === 1 ? a : `${a} ^ ${b}`;
  const literal = (word: bigint) => `u64(0x${word.toString(16)})`;
  const kept = `(${a} & ${literal(guards.lanes[half])})`;
  const centered = guards.sign[half] ? `(${kept} ^ ${literal(guards.sign[half])})` : kept;
  return `${centered} + ${literal(guards.bias[half])}`;
}
