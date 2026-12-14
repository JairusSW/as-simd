import {
  CallExpression, Expression, FunctionDeclaration, IdentifierExpression, Node, PropertyAccessExpression, Token,
} from "assemblyscript/dist/assemblyscript.js";
import { laneValue, saturatedBias } from "./saturated-bias.js";
import { walk } from "./source-tree.js";
import { wordBiasLiteral } from "./word-saturated-threshold.js";

export function wordBiasChain(node: CallExpression, method: (call: CallExpression) => string | undefined) {
  const op = /^(?:add_sat|sub_sat)<([iu])(8|16)>$/.exec(method(node) ?? "");
  if (!op) return;
  const [, kind, width] = op;
  const bits = Number(width) as 8 | 16;
  const signed = kind === "i";
  const type = kind + width;
  const offsets: number[] = [];
  let input: Expression = node;
  while (input instanceof CallExpression && input.args.length === 2) {
    const operation = method(input);
    const subtract = operation === `sub_sat<${type}>`;
    if (!subtract && operation !== `add_sat<${type}>`) break;
    const right = wordBiasLiteral(input.args[1], bits, method);
    const literal = right ?? (subtract ? undefined : wordBiasLiteral(input.args[0], bits, method));
    if (literal === undefined) break;
    const offset = laneValue(bits, signed, literal);
    offsets.push(subtract ? -offset : offset);
    input = input.args[right === undefined ? 1 : 0];
  }
  if (!offsets.length) return;
  return { bits, signed, type, offsets, input };
}

export function foldWordSaturatedBiases(fn: FunctionDeclaration,
  method: (call: CallExpression) => string | undefined): void {
  if (!fn.body) return;
  walk(fn.body, node => {
    if (!(node instanceof CallExpression) || !(node.expression instanceof PropertyAccessExpression) ||
        !(node.expression.expression instanceof IdentifierExpression)) return;
    const chain = wordBiasChain(node, method);
    if (!chain) return;
    const { bits, signed, type, offsets, input } = chain;
    const width = String(bits);
    const plan = saturatedBias(bits, signed, offsets);
    if (!plan) return;
    const range = node.range;
    const ns = node.expression.expression.text;
    const generic = ns === "v128";
    const call = (name: string, type: string, args: Expression[]) => Node.createCallExpression(
      Node.createPropertyAccessExpression(Node.createIdentifierExpression(ns, range),
        Node.createIdentifierExpression(name, range), range),
      generic ? [Node.createNamedType(Node.createSimpleTypeName(type, range), null, false, range)] : null,
      args, range);
    const splat = (raw: number) => {
      const value = laneValue(bits, true, raw);
      const literal = Node.createIntegerLiteralExpression(i64_new(Math.abs(value)), range);
      return call("splat", "i" + width,
        [value < 0 ? Node.createUnaryPrefixExpression(Token.Minus, literal, range) : literal]);
    };
    const suffix = signed ? "_s" : "_u";
    const make = (op: string, value: Expression, bound: number) =>
      call(generic || op === "add" ? op : op + suffix, op === "add" ? "i" + width : type, [value, splat(bound)]);
    let replacement: CallExpression;
    if ("constant" in plan) {
      if (offsets.length < 3) return;
      // Preserve a potentially trapping operand by clamping it to one value.
      const minimum = signed ? -(2 ** (bits - 1)) : 0;
      const limit = make("min", input, minimum);
      replacement = plan.constant === minimum ? limit : make("add", limit, plan.constant - minimum);
    } else {
      replacement = plan.steps.length
        ? plan.steps.reduce<Expression>((value, step) => make(step.op, value, step.value), input) as CallExpression
        : make("add", input, 0);
    }
    node.expression = replacement.expression;
    node.typeArguments = replacement.typeArguments;
    node.args = replacement.args;
  });
}
