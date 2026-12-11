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

// Match two bounds on the same vector parameter.
export function wordRange(
  input: Expression,
  reduction: string,
  operation: (call: CallExpression) => string | undefined,
  laneCall: (call: CallExpression) => readonly [string, number, string?] | undefined,
  helper: WordHelper | undefined,
  allowUnsigned: boolean,
  allowGeneral: boolean,
) {
  const bitmask = reduction.startsWith("bitmask");
  const width = /^(?:all_true|bitmask)<[iu](8|16|32)>$/.exec(reduction)?.[1];
  if (bitmask && !allowGeneral) return;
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
    const method = /^(lt|le|gt|ge)<([iu])(8|16|32)>$/.exec(laneCall(expr)?.[0] ?? "");
    if (!method || method[3] !== width || (method[2] === "u" && !allowUnsigned)) return;
    const [, relation, type] = method;
    const signed = type === "i";
    const reversed = expr.args[1] instanceof IdentifierExpression;
    const inclusive = relation === "ge" || relation === "le";
    if (!allowGeneral && (!inclusive || reversed)) return;
    const [value, limit] = reversed ? [expr.args[1], expr.args[0]] : expr.args;
    if (!(value instanceof IdentifierExpression) || (helper && value.text !== helper.params[0]) ||
        !(limit instanceof CallExpression) || limit.args.length !== 1 ||
        laneCall(limit)?.[0] !== `splat<i${width}>`) return;
    const literal = signedLiteral(limit.args[0]);
    const sign = 2 ** (Number(width) - 1);
    if (literal === undefined || !Number.isInteger(literal) || literal < -sign || literal >= sign) return;
    const n = !signed && literal < 0 ? literal + 2 * sign : literal;
    const lower = relation.startsWith("g") !== reversed;
    const normalized = inclusive ? n : n + (lower ? 1 : -1);
    const min = signed ? -sign : 0;
    if (normalized < min || normalized >= min + 2 * sign) return;
    return { n: normalized, value, signed, lower };
  }
  const first = bound(operands[0]);
  const last = bound(operands[1]);
  if (!first || !last || first.signed !== last.signed ||
      first.lower === last.lower || first.value.text !== last.value.text) return;
  const lower = first.lower ? first.n : last.n;
  const upper = first.lower ? last.n : first.n;
  const length = upper - lower + 1;
  const mask = Number.isInteger(Math.log2(length));
  if (length <= 0 || (!mask && !allowGeneral)) return;

  function repeated(n: number): string {
    const lane = BigInt.asUintN(Number(width), BigInt(n));
    return "0x" + lane.toString(16).padStart(Number(width) / 4, "0").repeat(64 / Number(width));
  }
  return {
    value: first.value,
    types: [
      (last.signed ? "i" : "u") + width,
      last.lower ? "bool" : "i32",
      ...(bitmask ? [mask ? "bool" : "i32"] : []),
    ].join(", "),
    bias: repeated(-lower),
    fn: bitmask ? "rangeMask" : mask ? "rangeAll" : "boundedRangeAll",
    outside: repeated(mask ? ~(length - 1) : length - 1),
    lastLimit: repeated(last.n),
  };
}
