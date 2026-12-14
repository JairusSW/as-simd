import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, Expression, ExpressionStatement, IdentifierExpression,
  Node, ParenthesizedExpression, PropertyAccessExpression, ReturnStatement, Statement, Token, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";
import { wordLaneRead } from "./word-scalar-reads.js";
import type { WordLocals } from "./word-locals.js";

function sumOfLanes(value: Expression, vector: string, injected: readonly string[]) {
  let lanes = 0;
  let type = "";
  function visit(node: Expression): boolean {
    if (node instanceof ParenthesizedExpression) return visit(node.expression);
    if (node instanceof BinaryExpression) return node.operator === Token.Plus && visit(node.left) && visit(node.right);
    if (!(node instanceof CallExpression)) return false;
    let extraction = node;
    let cast: string | undefined;
    if (node.expression instanceof IdentifierExpression && (node.expression.text === "u32" || node.expression.text === "i32") &&
        !node.typeArguments?.length && node.args.length === 1 && node.args[0] instanceof CallExpression) {
      cast = node.expression.text;
      extraction = node.args[0];
    }
    const read = wordLaneRead(extraction, injected);
    if (!read || read.width !== 32 || !(read.input instanceof IdentifierExpression) || read.input.text !== vector) return false;
    const bit = 1 << read.lane;
    const resultType = cast ?? read.type;
    if (lanes & bit || (type && type !== resultType) || (resultType !== "u32" && resultType !== "i32")) return false;
    lanes |= bit;
    type = resultType;
    return true;
  }
  return visit(value) && lanes === 15 ? type : undefined;
}

function sumConsumer(stmt: Statement) {
  if (stmt instanceof ReturnStatement && stmt.value)
    return { value: stmt.value, replace: (value: Expression) => { stmt.value = value; } };
  if (stmt instanceof ExpressionStatement && stmt.expression instanceof BinaryExpression) {
    const assignment = stmt.expression;
    if (assignment.left instanceof IdentifierExpression && [Token.Equals, Token.Plus_Equals].includes(assignment.operator))
      return { value: assignment.right, replace: (value: Expression) => { assignment.right = value; } };
  }
  if (stmt instanceof VariableStatement && stmt.declarations.length === 1) {
    const [decl] = stmt.declarations;
    if (decl.initializer) return { value: decl.initializer, replace: (value: Expression) => { decl.initializer = value; } };
  }
  return undefined;
}

/** Fold adjacent single-use widening declarations and a full horizontal sum.
 * The original word local stays in the transaction that removes vector objects. */
export function foldWordHorizontalSums(
  body: BlockStatement, locals: WordLocals, prefix: string, injected: readonly string[],
  lane: (call: CallExpression) => string | undefined,
): (() => void)[] {
  const references = new Map<string, number>();
  walk(body, (node, parent) => {
    if (node instanceof IdentifierExpression && !(parent instanceof PropertyAccessExpression && parent.property === node))
      references.set(node.text, (references.get(node.text) ?? 0) + 1);
  });
  const widen = (stmt: Statement, type: string, reads: number) => {
    if (!(stmt instanceof VariableStatement) || stmt.declarations.length !== 1) return;
    const [decl] = stmt.declarations;
    const init = decl.initializer;
    if (!(decl.flags & CommonFlags.Const) || references.get(decl.name.text) !== reads + 1 ||
        !(init instanceof CallExpression) || lane(init) !== `extadd_pairwise<${type}>` || init.args.length !== 1 ||
        !(init.args[0] instanceof IdentifierExpression)) return;
    return { name: decl.name.text, input: init.args[0].text };
  };
  const plans: (() => () => void)[] = [];
  walk(body, block => {
    if (!(block instanceof BlockStatement)) return;
    for (let i = 1; i < block.statements.length; i++) {
      const stmt = block.statements[i];
      const sum = sumConsumer(stmt);
      if (!sum) continue;
      const wide = widen(block.statements[i - 1], "u16", 4);
      if (!wide) continue;
      const type = sumOfLanes(sum.value, wide.name, injected);
      if (!type) continue;
      const narrow = i > 1 ? widen(block.statements[i - 2], "u8", 1) : undefined;
      const bytes = narrow?.name === wide.input;
      const local = locals.get(bytes ? narrow.input : wide.input);
      if (!local) continue;
      const range = sum.value.range;
      const id = (name: string) => Node.createIdentifierExpression(name, range);
      const target = Node.createPropertyAccessExpression(id(prefix), id(bytes ? "sumUnsignedBytes" : "sumUnsignedHalfwords"), range);
      const call = Node.createCallExpression(target, null, [id(local.lo), id(local.hi)], range);
      const replacement = type === "u32" ? call : Node.createCallExpression(id(type), null, [call], range);
      const count = bytes ? 2 : 1;
      plans.push(() => {
        const removed = block.statements.splice(block.statements.indexOf(stmt) - count, count);
        sum.replace(replacement);
        return () => {
          block.statements.splice(block.statements.indexOf(stmt), 0, ...removed);
          sum.replace(sum.value);
        };
      });
    }
  });
  return plans.map(apply => apply());
}
