import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";

/** Move an ordered comparison before rounding or saturation. */
export function wordSumThreshold(
  compare: Expression,
  lane: (call: CallExpression) => string | undefined,
  literal: (expr: Expression, width: number) => number | undefined,
) {
  if (!(compare instanceof CallExpression) || compare.args.length !== 2) return;
  const predicate = /^(gt|ge|lt|le)<([iu])(8|16)>$/.exec(lane(compare) ?? "");
  if (!predicate) return;
  const [, relation, sign, bits] = predicate;
  const width = Number(bits);
  const type = sign + bits;
  const modulus = 2 ** width;
  const signed = sign === "i";
  const right = literal(compare.args[1], width);
  const reverse = right === undefined;
  const bound = right ?? literal(compare.args[0], width);
  const input = compare.args[reverse ? 1 : 0];
  if (bound === undefined || !(input instanceof CallExpression) || input.args.length !== 2) return;

  const operator = lane(input);
  const average = !signed && operator === `avgr<${type}>`;
  const subtract = operator === `sub_sat<${type}>`;
  if (!average && !subtract && operator !== `add_sat<${type}>`) return;

  const min = signed ? -modulus / 2 : 0;
  const limit = (bound >>> 0) % modulus;
  const cutoff = (signed && limit >= modulus / 2 ? limit - modulus : limit) -
    Number(reverse ? relation === "gt" || relation === "le" : relation === "ge" || relation === "lt");
  if (cutoff < min || cutoff >= min + modulus - 1) return;

  // For subtraction the complemented right operand contributes modulus - 1 - b.
  // For signed addition the two sign biases together contribute modulus.
  const sum = average ? 2 * cutoff : subtract ? modulus - 1 + cutoff : signed ? modulus + cutoff : cutoff;
  const invert = reverse ? relation === "gt" || relation === "ge" : relation === "lt" || relation === "le";
  return { operands: input.args, type, width, subtract, invert, sum };
}
