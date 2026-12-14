import {
  AssertionExpression, CallExpression, Expression, FunctionDeclaration, IntegerLiteralExpression, Node,
  PropertyAccessExpression, Token, UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import { magnitudeThreshold, saturatedDifferenceRelation, translateSaturatedThreshold, type SaturatedRelation } from "./saturated-threshold.js";
import { simpleType, walk } from "./source-tree.js";
import { irrelevantExtremumBound } from "./extrema-threshold.js";

export function wordBiasLiteral(expr: Expression, width: number, method: (call: CallExpression) => string | undefined) {
  if (!(expr instanceof CallExpression) || expr.args.length !== 1) return;
  const splatMethod = method(expr);
  if (splatMethod !== `splat<i${width}>` && splatMethod !== `splat<u${width}>`) return;
  const arg = expr.args[0];
  const type = splatMethod.slice(6, -1);
  const asserted = arg instanceof AssertionExpression && simpleType(arg.toType ?? undefined, type);
  const input = asserted ? arg.expression : arg;
  const negative = input instanceof UnaryPrefixExpression && input.operator === Token.Minus;
  const node = negative ? input.operand : input;
  if (!(node instanceof IntegerLiteralExpression)) return;
  const literal = i64_to_f64(node.value) * (negative ? -1 : 1);
  if (asserted) return literal >= -0x80000000 && literal <= 0xffffffff ? literal : undefined;
  const signed = type.startsWith("i");
  const magnitude = 2 ** (signed ? width - 1 : width);
  const minimum = signed ? -magnitude : 0;
  return literal >= minimum && literal < magnitude ? literal : undefined;
}

export function foldWordExtremaThresholds(fn: FunctionDeclaration,
  method: (call: CallExpression) => string | undefined): void {
  if (!fn.body) return;
  walk(fn.body, node => {
    if (!(node instanceof CallExpression) || node.args.length !== 2) return;
    const cmp = /^(gt|ge|lt|le)<([iu])(8|16|32)>$/.exec(method(node) ?? "");
    if (!cmp) return;
    const relation = cmp[1] as "lt" | "le" | "gt" | "ge";
    const bits = Number(cmp[3]) as 8 | 16 | 32;
    const splat = (expr: Expression) => wordBiasLiteral(expr, bits, method);
    const right = splat(node.args[1]);
    const cutoff = right ?? splat(node.args[0]);
    if (cutoff === undefined) return;
    const reversed = right === undefined;
    const side = reversed ? 1 : 0;
    const type = `${cmp[2]}${bits}`;
    let value = node.args[side];
    while (value instanceof CallExpression && value.args.length === 2) {
      const lane = method(value);
      const maximum = lane === `max<${type}>`;
      if (!maximum && lane !== `min<${type}>`) break;
      const literal = splat(value.args[1]);
      const bound = literal ?? splat(value.args[0]);
      if (bound === undefined || !irrelevantExtremumBound(bits, cmp[2] === "i", maximum, relation, reversed, bound, cutoff)) break;
      value = value.args[literal === undefined ? 1 : 0];
    }
    node.args[side] = value;
  });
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

function foldMagnitude(node: CallExpression, input: Expression, width: 8 | 16, unsigned: boolean,
  cutoff: number, op: SaturatedRelation, reversed: boolean, method: (call: CallExpression) => string | undefined): boolean {
  const setting = process.env["AS_SIMD_MAGNITUDE_THRESHOLDS"];
  if (setting === "0" || !(input instanceof CallExpression) || input.args.length !== 1 ||
      method(input) !== `abs<i${width}>` || !(node.expression instanceof PropertyAccessExpression)) return false;
  const plan = magnitudeThreshold(width, op, !unsigned, reversed, cutoff & (2 ** width - 1), setting === "range");
  if (!plan) return false;
  const range = node.range;
  const id = (name: string) => Node.createIdentifierExpression(name, range);
  const namespace = node.expression.expression;
  const generic = !!node.typeArguments?.length;
  // Addition and splat are bitwise identical for signed and unsigned lanes.
  // Use the signed spellings recognized by the packed arithmetic lowering.
  const arithmeticType = generic
    ? [Node.createNamedType(Node.createSimpleTypeName(`i${width}`, range), null, false, range)]
    : null;
  const unsignedOp = plan.relation !== "eq" && plan.relation !== "ne";
  const call = (name: string, args: Expression[]) => Node.createCallExpression(
    Node.createPropertyAccessExpression(namespace, id(name), range), arithmeticType, args, range);
  const splat = (value: number) => {
    const sign = 2 ** (width - 1);
    const negative = value >= sign;
    const literal = Node.createIntegerLiteralExpression(i64_new(negative ? 2 * sign - value : value), range);
    return call("splat", [negative ? Node.createUnaryPrefixExpression(Token.Minus, literal, range) : literal]);
  };
  const value = plan.bias ? call("add", [input.args[0], splat(plan.bias)]) : input.args[0];
  node.expression.property = id(unsignedOp && !generic ? plan.relation + "_u" : plan.relation);
  node.args = [value, splat(plan.threshold)];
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
    if (foldMagnitude(node, node.args[valueIndex], bits, kind === "u", cutoff,
        op as SaturatedRelation, valueIndex === 1, method)) return;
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
