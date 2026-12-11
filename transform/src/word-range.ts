import {
  CallExpression,
  Expression,
  IdentifierExpression,
  IntegerLiteralExpression,
  Token,
  UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";

function signedLiteral(expr: Expression): number | undefined {
  if (expr instanceof IntegerLiteralExpression) return i64_to_f64(expr.value);
  if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus &&
      expr.operand instanceof IntegerLiteralExpression) return -i64_to_f64(expr.operand.value);
  return undefined;
}

// Match two inclusive bounds on the same vector parameter.
export function wordRange(
  input: Expression,
  reduction: string,
  operation: (call: CallExpression) => string | undefined,
  laneCall: (call: CallExpression) => readonly [string, number, string?] | undefined,
  helper: WordHelper | undefined,
  allowUnsigned: boolean,
) {
  const width = /^all_true<i(8|16|32)>$/.exec(reduction)?.[1];
  if (!width || (helper && helper.params.length !== 1) ||
      !(input instanceof CallExpression) || operation(input) !== "and" || input.args.length !== 2) return;
  let operands = input.args;
  if (helper?.writes.length === 2) {
    const [a, b] = helper.writes;
    if (a.name === b.name || a.name === helper.params[0] || b.name === helper.params[0] ||
        operands.some(arg => !(arg instanceof IdentifierExpression))) return;
    const names = operands.map(arg => (arg as IdentifierExpression).text);
    if (!(names.includes(a.name) && names.includes(b.name))) return;
    // The lane namespace's saved high word comes from the last comparison
    // in statement order, even if AND reads the locals in reverse order.
    operands = [a.value, b.value];
  } else if (helper?.writes.length) return;

  function bound(expr: Expression) {
    if (!(expr instanceof CallExpression) || expr.args.length !== 2) return;
    const method = laneCall(expr)?.[0];
    if (!method) return;
    const signed = method === `ge<i${width}>` || method === `le<i${width}>`;
    if (!signed && (!allowUnsigned || (method !== `ge<u${width}>` && method !== `le<u${width}>`))) return;
    const [value, limit] = expr.args;
    if (!(value instanceof IdentifierExpression) || (helper && value.text !== helper.params[0]) ||
        !(limit instanceof CallExpression) || limit.args.length !== 1 ||
        laneCall(limit)?.[0] !== `splat<i${width}>`) return;
    const literal = signedLiteral(limit.args[0]);
    const sign = 2 ** (Number(width) - 1);
    if (literal === undefined || !Number.isInteger(literal) || literal < -sign || literal >= sign) return;
    const n = !signed && literal < 0 ? literal + 2 * sign : literal;
    return { n, value, signed, lower: method.startsWith("ge") };
  }
  const first = bound(operands[0]);
  const last = bound(operands[1]);
  if (!first || !last || first.signed !== last.signed ||
      first.lower === last.lower || first.value.text !== last.value.text) return;
  const lower = first.lower ? first.n : last.n;
  const upper = first.lower ? last.n : first.n;
  const length = upper - lower + 1;
  if (!Number.isInteger(Math.log2(length))) return;

  function repeated(n: number): string {
    const lane = BigInt.asUintN(Number(width), BigInt(n));
    return "0x" + lane.toString(16).padStart(Number(width) / 4, "0").repeat(64 / Number(width));
  }
  return {
    value: first.value,
    type: (last.signed ? "i" : "u") + width,
    lastLower: last.lower ? "bool" : "i32",
    bias: repeated(-lower),
    outside: repeated(~(length - 1)),
    lastLimit: repeated(last.n),
  };
}
