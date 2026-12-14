import {
  AssertionExpression, CallExpression, Expression, FunctionDeclaration, Node, PropertyAccessExpression, Token,
} from "assemblyscript/dist/assemblyscript.js";
import { saturatedDifferenceRelation, translateSaturatedThreshold, type SaturatedRelation } from "./saturated-threshold.js";
import { simpleType, walk } from "./source-tree.js";
import { signedDotLiteral } from "./word-halfword-dot.js";

export function wordBiasLiteral(expr: Expression, width: number, method: (call: CallExpression) => string | undefined) {
  if (!(expr instanceof CallExpression) || expr.args.length !== 1) return;
  const splatMethod = method(expr);
  if (splatMethod !== `splat<i${width}>` && splatMethod !== `splat<u${width}>`) return;
  const arg = expr.args[0];
  const type = splatMethod.slice(6, -1);
  if (arg instanceof AssertionExpression && simpleType(arg.toType ?? undefined, type))
    return signedDotLiteral(arg.expression);
  const literal = signedDotLiteral(arg);
  const signed = type.startsWith("i");
  const magnitude = 2 ** (signed ? width - 1 : width);
  const minimum = signed ? -magnitude : 0;
  return literal !== undefined && literal >= minimum && literal < magnitude ? literal : undefined;
}

function foldDifference(node: CallExpression, input: Expression, cutoff: number, width: string,
  kind: string, op: SaturatedRelation, reversed: boolean,
  method: (call: CallExpression) => string | undefined): boolean {
  if (cutoff !== 0 || !(input instanceof CallExpression) || input.args.length !== 2 ||
      !(node.expression instanceof PropertyAccessExpression)) return false;
  const diff = /^sub_sat<([iu])(8|16)>$/.exec(method(input) ?? "");
  if (!diff || diff[2] !== width || (op !== "eq" && op !== "ne" && diff[1] !== kind)) return false;
  const signed = diff[1] === "i";
  const direct = saturatedDifferenceRelation(op, signed, reversed);
  if (!direct) return false;
  const range = node.expression.property.range;
  const ordered = direct !== "eq" && direct !== "ne";
  const generic = node.typeArguments?.length === 1;
  const name = !generic && ordered ? direct + (signed ? "_s" : "_u") : direct;
  node.expression.property = Node.createIdentifierExpression(name, range);
  if (generic && ordered) {
    node.typeArguments = [Node.createNamedType(Node.createSimpleTypeName(diff[1] + width, range), null, false, range)];
  }
  node.args = input.args;
  return true;
}

export function foldWordSaturatedThresholds(fn: FunctionDeclaration,
  method: (call: CallExpression) => string | undefined): void {
  if (!fn.body) return;
  walk(fn.body, node => {
    if (!(node instanceof CallExpression) || node.args.length !== 2) return;
    const comparison = /^(gt|ge|lt|le|eq|ne)<([iu])(8|16)>$/.exec(method(node) ?? "");
    if (!comparison) return;
    const [, op, kind, width] = comparison;
    const bits = Number(width) as 8 | 16;
    const splat = (expr: Expression) => wordBiasLiteral(expr, bits, method);
    const right = splat(node.args[1]);
    const cutoff = right ?? splat(node.args[0]);
    if (cutoff === undefined) return;
    const valueIndex = right === undefined ? 1 : 0;
    if (foldDifference(node, node.args[valueIndex], cutoff, width, kind,
        op as SaturatedRelation, valueIndex === 1, method)) return;
    if (op === "eq" || op === "ne") return;
    const bound = node.args[1 - valueIndex] as CallExpression;
    const crossesAbove = (op === "gt" || op === "le") !== (valueIndex === 1);
    let threshold = cutoff;
    let value = node.args[valueIndex];
    while (value instanceof CallExpression && value.args.length === 2) {
      const operation = method(value);
      const subtract = operation === `sub_sat<${kind}${width}>`;
      if (!subtract && operation !== `add_sat<${kind}${width}>`) break;
      const rhs = splat(value.args[1]);
      const bias = rhs ?? (subtract ? undefined : splat(value.args[0]));
      if (bias === undefined) break;
      const adjusted = translateSaturatedThreshold(bits, kind === "i", crossesAbove, threshold, bias, subtract);
      if (adjusted === undefined) break;
      threshold = adjusted;
      value = value.args[rhs === undefined ? 1 : 0];
    }
    if (value === node.args[valueIndex]) return;
    const unsigned = method(bound) === `splat<u${width}>`;
    const modulus = 2 ** bits;
    threshold &= modulus - 1;
    if (!unsigned && threshold >= modulus / 2) threshold -= modulus;
    const range = bound.args[0].range;
    const literal = Node.createIntegerLiteralExpression(i64_new(Math.abs(threshold)), range);
    bound.args[0] = threshold < 0 ? Node.createUnaryPrefixExpression(Token.Minus, literal, range) : literal;
    node.args[valueIndex] = value;
  });
}
