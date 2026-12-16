import {
  CallExpression,
  Expression,
  IdentifierExpression,
} from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
import { wordBiasLiteral } from "./word-saturated-threshold.js";

/** Keep a wrapping interval and a singleton in top-bit form until reduction. */
export function wordRangeOrLane(
  input: Expression,
  reduction: string,
  operation: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined,
  literal: (expr: Expression, width: number) => number | undefined,
  helper: WordHelper | undefined,
) {
  const width = Number(/^bitmask<[iu](8|16|32)>$/.exec(reduction)?.[1]);
  if (!width || (helper && (helper.params.length !== 1 || helper.writes.length)) ||
      !(input instanceof CallExpression) || operation(input) !== "or" || input.args.length !== 2) return;
  const [left, right] = input.args;
  if (!(left instanceof CallExpression) || !(right instanceof CallExpression)) return;
  const equality = `eq<i${width}>`;
  const [single, interval] = lane(left) === equality ? [left, right] : [right, left];
  if (lane(single) !== equality || single.args.length !== 2 || interval.args.length !== 2) return;
  const [a, b] = single.args;
  const constant = literal(b, width);
  const value = constant === undefined ? b : a;
  const member = constant ?? literal(a, width);
  if (!(value instanceof IdentifierExpression) || (helper && value.text !== helper.params[0]) ||
      member === undefined) return;
  const relation = lane(interval);
  const reverse = relation === `ge<u${width}>` || relation === `gt<u${width}>`;
  const strict = relation === `lt<u${width}>` || relation === `gt<u${width}>`;
  if (!reverse && !strict && relation !== `le<u${width}>`) return;
  const [shifted, bound] = reverse ? [interval.args[1], interval.args[0]] : interval.args;
  if (!(shifted instanceof CallExpression) || shifted.args.length !== 2) return;
  const op = lane(shifted);
  const subtract = op === `sub<i${width}>`;
  if (!subtract && op !== `add<i${width}>`) return;
  const [src, offset] = shifted.args;
  const swap = !subtract && !(src instanceof IdentifierExpression && src.text === value.text);
  const shift = swap ? src : offset;
  const read = swap ? offset : src;
  if (!(read instanceof IdentifierExpression) || read.text !== value.text) return;
  const immediate = literal(shift, width);
  const cutoff = literal(bound, width);
  if (immediate === undefined || cutoff === undefined) return;
  const modulus = 2 ** width;
  const limit = (cutoff >>> 0) % modulus - Number(strict);
  if (limit < 0 || limit === modulus - 1) return;
  const powerOfTwo = Number.isInteger(Math.log2(limit + 1));
  return { value, width, bias: subtract ? -immediate : immediate, limit: powerOfTwo ? ~limit : limit,
    member, powerOfTwo };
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
  if (!width || (helper && helper.params.length !== 1) || !(input instanceof CallExpression) ||
      input.args.length !== 2) return;
  const op = operation(input);
  const complement = op === "or";
  if (op !== "and" && !complement) return;
  let operands = input.args;
  if (helper?.writes.length === 2) {
    const [a, b] = helper.writes;
    if (a.name === b.name || a.name === helper.params[0] || b.name === helper.params[0] ||
        operands.some(arg => !(arg instanceof IdentifierExpression))) return;
    const names = operands.map(arg => (arg as IdentifierExpression).text);
    if (!(names.includes(a.name) && names.includes(b.name))) return;
    // The lane namespace's saved high word comes from the last comparison
    // in statement order, even if their combination reads the locals in reverse order.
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
    if (!(value instanceof IdentifierExpression) || (helper && value.text !== helper.params[0])) return;
    const literal = wordBiasLiteral(limit, Number(width), call => laneCall(call)?.[0]);
    if (literal === undefined) return;
    const sign = 2 ** (Number(width) - 1);
    const raw = (literal >>> 0) % (2 * sign);
    const n = signed && raw >= sign ? raw - 2 * sign : raw;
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
  const lowerBound = first.lower ? first.n : last.n;
  const upperBound = first.lower ? last.n : first.n;
  const lower = complement ? upperBound + 1 : lowerBound;
  const upper = complement ? lowerBound - 1 : upperBound;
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
    complement,
  };
}
