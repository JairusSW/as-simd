import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, Expression, ExpressionStatement, ForStatement,
  IdentifierExpression, IntegerLiteralExpression, ParenthesizedExpression, PropertyAccessExpression, Statement, Token,
  UnaryPostfixExpression, UnaryPrefixExpression, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

function constant(expr: Expression | null): number | undefined {
  if (!(expr instanceof IntegerLiteralExpression)) return;
  const n = i64_to_f64(expr.value);
  return n >= 0 && n <= 0xffffffff ? n : undefined;
}

function declared(stmt: Statement | null) {
  return stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
}

function bound(expr: Expression | null, builtinMin: boolean): number | undefined {
  if (builtinMin && expr instanceof CallExpression && expr.expression instanceof IdentifierExpression &&
      expr.expression.text === "min" && expr.args.length === 2 && expr.typeArguments?.length === 1 &&
      simpleType(expr.typeArguments[0], "u32")) {
    const limits = expr.args.map(constant).filter(n => n !== undefined);
    return limits.length ? Math.min(...limits) : undefined;
  }
  return constant(expr);
}

/** An unsigned, zero-based induction variable bounds the number of one-bit
 * increments. Only writes to the single zero-initialized counter are allowed. */
export function boundedPredicateCounters(
  body: BlockStatement,
  capsWithMin: boolean,
  isZero: (expr: Expression | null, width: string) => boolean,
  update: (call: CallExpression) => { increment: boolean; width: string; value: Expression } | undefined,
): WeakSet<CallExpression> {
  const bounded = new WeakSet<CallExpression>();
  walk(body, block => {
    if (!(block instanceof BlockStatement)) return;
    const bounds = new Map<string, number>();
    for (const [pos, stmt] of block.statements.entries()) {
      const local = declared(stmt);
      if (local) {
        if (local.flags & CommonFlags.Const && (!local.type || simpleType(local.type, "u32"))) {
          const cap = bound(local.initializer, capsWithMin);
          if (cap !== undefined) bounds.set(local.name.text, cap);
        }
        continue;
      }
      if (!(stmt instanceof ForStatement) || !(stmt.body instanceof BlockStatement)) continue;
      const counter = declared(block.statements[pos - 1] ?? null);
      const index = declared(stmt.initializer);
      if (!counter || !(counter.flags & CommonFlags.Let) || !index || !(index.flags & CommonFlags.Let) ||
          !simpleType(index.type ?? undefined, "u32") || constant(index.initializer) !== 0 ||
          counter.name.text === index.name.text) continue;
      const { condition, incrementor } = stmt;
      if (!(condition instanceof BinaryExpression) || condition.operator !== Token.LessThan ||
          !(condition.left instanceof IdentifierExpression) || condition.left.text !== index.name.text ||
          !(incrementor instanceof UnaryPostfixExpression || incrementor instanceof UnaryPrefixExpression) ||
          incrementor.operator !== Token.Plus_Plus || !(incrementor.operand instanceof IdentifierExpression) ||
          incrementor.operand.text !== index.name.text) continue;
      const limit = condition.right instanceof IdentifierExpression ? bounds.get(condition.right.text) : constant(condition.right);
      if (limit === undefined || (condition.right instanceof IdentifierExpression &&
          (condition.right.text === counter.name.text || condition.right.text === index.name.text))) continue;

      for (const inner of stmt.body.statements) {
        if (!(inner instanceof ExpressionStatement) || !(inner.expression instanceof BinaryExpression)) continue;
        const { left, right, operator } = inner.expression;
        if (operator !== Token.Equals || !(left instanceof IdentifierExpression) || left.text !== counter.name.text ||
            !(right instanceof CallExpression)) continue;
        const increment = update(right);
        if (!increment || !increment.increment || !(increment.value instanceof IdentifierExpression) ||
            increment.value.text !== counter.name.text || !isZero(counter.initializer, increment.width) ||
            limit >= 2 ** Number(increment.width)) continue;

        let otherWrite = false;
        walk(stmt.body, (node, parent) => {
          if (!(node instanceof IdentifierExpression) ||
              (parent instanceof PropertyAccessExpression && parent.property === node)) return;
          if (node.text === counter.name.text && node !== left && node !== increment.value) otherWrite = true;
          if (node.text === index.name.text && (
            parent instanceof ParenthesizedExpression ||
            parent instanceof BinaryExpression && parent.left === node &&
              parent.operator >= Token.Equals && parent.operator <= Token.Caret_Equals ||
            (parent instanceof UnaryPrefixExpression || parent instanceof UnaryPostfixExpression) &&
              (parent.operator === Token.Plus_Plus || parent.operator === Token.Minus_Minus)
          )) otherWrite = true;
        });
        if (!otherWrite) bounded.add(right);
      }
    }
  });
  return bounded;
}
