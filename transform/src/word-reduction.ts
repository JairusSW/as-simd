import {
  BinaryExpression,
  CallExpression,
  Expression,
  IdentifierExpression,
  IntegerLiteralExpression,
  ParenthesizedExpression,
  PropertyAccessExpression,
  Token,
} from "assemblyscript/dist/assemblyscript.js";

import { genericLaneType } from "./source-tree.js";

const operators = new Map([
  [Token.Ampersand, "&"],
  [Token.Bar, "|"],
  [Token.Caret, "^"],
]);

// Sign extension distributes over these three bitwise operations. Delay it
// until after the last lane, when the caller's i32 return type is known.
export function wordReduction(
  root: Expression,
  injected: readonly string[],
  vectors: Set<string>,
) {
  if (!(root instanceof BinaryExpression)) return;
  const op = operators.get(root.operator);
  if (!op) return;
  let vector: IdentifierExpression | undefined,
    method = "",
    bits = 0;
  const lanes = new Set<number>();
  function visit(expr: Expression): boolean {
    if (expr instanceof ParenthesizedExpression) return visit(expr.expression);
    if (expr instanceof BinaryExpression)
      return (
        expr.operator === rootOperator && visit(expr.left) && visit(expr.right)
      );
    if (!(expr instanceof CallExpression)) return false;
    if (
      !expr.typeArguments?.length &&
      expr.expression instanceof IdentifierExpression &&
      /^(u32|i32)$/.test(expr.expression.text) &&
      expr.args.length === 1
    )
      return visit(expr.args[0]);
    const member = expr.expression;
    if (
      !(member instanceof PropertyAccessExpression) ||
      !(member.expression instanceof IdentifierExpression) ||
      expr.args.length !== 2
    )
      return false;
    const ns = member.expression.text;
    if (!injected.includes(ns)) return false;
    let name = member.property.text;
    let width = 0;
    if (ns === "v128" && name === "extract_lane") {
      const type = genericLaneType(expr);
      if (!type || !/^[iu](8|16|32)$/.test(type)) return false;
      width = Number(type.slice(1));
      if (width !== 32) name += type.startsWith("i") ? "_s" : "_u";
    } else {
      if (expr.typeArguments?.length) return false;
      width =
        ns === "i8x16" ? 8 : ns === "i16x8" ? 16 : ns === "i32x4" ? 32 : 0;
      if (
        !width ||
        !(width === 32
          ? name === "extract_lane"
          : /^extract_lane_[us]$/.test(name))
      )
        return false;
    }
    const [value, index] = expr.args;
    if (
      !(value instanceof IdentifierExpression) ||
      !vectors.has(value.text) ||
      !(index instanceof IntegerLiteralExpression)
    )
      return false;
    if (
      vector &&
      (vector.text !== value.text || method !== name || bits !== width)
    )
      return false;
    const lane = i64_to_f64(index.value);
    if (lane < 0 || lane >= 128 / width || lanes.has(lane)) return false;
    vector = value;
    method = name;
    bits = width;
    lanes.add(lane);
    return true;
  }
  const rootOperator = root.operator;
  if (!visit(root) || !vector || lanes.size !== 128 / bits) return;
  const type = (method.endsWith("_s") ? "i" : "u") + bits;
  const fold = (lo: string, hi: string) => {
    const statements = [`let x = ${lo} ${op} ${hi};`];
    for (let shift = 32; shift >= bits; shift >>= 1)
      statements.push(`x = x ${op} (x >> ${shift});`);
    return statements.join(" ") + ` return ${type}(x);`;
  };
  return { vector, body: fold("v.lo", "v.hi"), fold };
}
