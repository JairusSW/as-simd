import {
  CallExpression, Expression, IdentifierExpression, IntegerLiteralExpression, Token, UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import { planLaneSet } from "./lane-set.js";
import type { WordHelper } from "./word-helpers.js";

export function wordLaneEquality(
  input: Expression, reduction: string,
  operation: (call: CallExpression) => string | undefined,
  laneCall: (call: CallExpression) => readonly [string, number, string?] | undefined,
  helper: WordHelper | undefined,
  halfwordsOnly: boolean,
) {
  const width = /^bitmask<i(16|32)>$/.exec(reduction)?.[1];
  if (!width || halfwordsOnly && width !== "16" || (helper && (helper.writes.length || helper.params.length !== 1)) ||
      !(input instanceof CallExpression)) return;
  const combine = operation(input);
  if (combine !== "or" && combine !== "and") return;
  const negative = combine === "and";
  const comparator = `${negative ? "ne" : "eq"}<i${width}>`;
  const bits = width === "16" ? 16 : 32;
  const full = 2 ** bits - 1;
  const values: number[] = [];
  let value: IdentifierExpression | undefined;
  let budget = 15;
  function collect(expr: Expression): boolean {
    if (--budget < 0 || !(expr instanceof CallExpression) || expr.args.length !== 2) return false;
    const [left, right] = expr.args;
    if (operation(expr) === combine) return collect(left) && collect(right);
    if (laneCall(expr)?.[0] !== comparator) return false;
    const [candidate, splat] = left instanceof IdentifierExpression ? [left, right] : [right, left];
    if (!(candidate instanceof IdentifierExpression) ||
        (value && candidate.text !== value.text) || (helper && candidate.text !== helper.params[0]) ||
        !(splat instanceof CallExpression) || laneCall(splat)?.[0] !== `splat<i${width}>` ||
        splat.args.length !== 1) return false;
    const [arg] = splat.args;
    const constant = arg instanceof IntegerLiteralExpression ? i64_to_f64(arg.value)
      : arg instanceof UnaryPrefixExpression && arg.operator === Token.Minus &&
        arg.operand instanceof IntegerLiteralExpression ? -i64_to_f64(arg.operand.value) : undefined;
    const sign = 2 ** (bits - 1);
    if (constant === undefined || constant < -sign || constant >= sign) return false;
    value = candidate;
    values.push((constant & full) >>> 0);
    return true;
  }
  if (!collect(input) || !value) return;
  const plan = planLaneSet(bits, full, [...new Set(values)], values.length);
  if (!plan) return;
  const packed = (lane: number) => "0x" + ((lane & full) >>> 0).toString(16).padStart(bits / 4, "0").repeat(64 / bits);
  const args = [packed(-plan.bias), packed(plan.fixed), packed(plan.expected), packed(plan.extra ?? 0),
    String(plan.extra !== undefined), packed(values[values.length - 1])];
  return { value, args, types: `i${width}, ${negative ? "bool" : "i32"}` };
}
