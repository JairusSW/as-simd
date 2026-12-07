import {
  BinaryExpression,
  BlockStatement,
  CallExpression,
  CommonFlags,
  Expression,
  ExpressionStatement,
  IdentifierExpression,
  Node,
  Statement,
  Token,
  VariableDeclaration,
} from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";

export type WordLocal = {
  lo: string;
  hi: string;
  declaration: VariableDeclaration;
  scope: Node;
};

export type WordLocals = ReadonlyMap<string, WordLocal>;

/**
 * Commit a representation change only once all reads and writes of each
 * surviving local have lowered. Failed candidates may make another candidate
 * unlowerable (for example when a copy would expose its address).
 */
export function lowerWordLocals(
  body: BlockStatement,
  locals: Map<string, WordLocal>,
  prefix: string,
  statement: (text: string) => Statement,
  lower: (call: CallExpression, locals: WordLocals, input?: Expression) => void,
  checkpoint: () => () => void,
): Iterable<string> {
  walk(body, (node, parent) => {
    if (!(node instanceof IdentifierExpression)) return;
    const local = locals.get(node.text);
    if (!local || local.declaration.name === node) return;
    if (
      node.range.start < local.declaration.range.end ||
      node.range.end > local.scope.range.end ||
      (parent instanceof BinaryExpression &&
        parent.left === node &&
        parent.operator === Token.Equals &&
        (local.declaration.flags & CommonFlags.Const))
    ) {
      locals.delete(node.text);
    }
  });

  for (let attempt = 0; locals.size && attempt < 4; attempt++) {
    const reset = checkpoint();
    const undo: (() => void)[] = [];
    const failed = new Set<string>();
    const declarations = new Set<IdentifierExpression>();
    const write = (
      local: WordLocal,
      input: Expression,
      initializer: boolean,
    ) => {
      const range = input.range;
      const id = (name: string) => Node.createIdentifierExpression(name, range);
      const prop = (receiver: Expression, name: string) =>
        Node.createPropertyAccessExpression(receiver, id(name), range);
      const callee = id(local.lo);
      const call = Node.createCallExpression(callee, null, [], range);
      lower(call, locals, input);
      if (call.expression === callee) return;
      const assign = (name: string, value: Expression) =>
        Node.createBinaryExpression(Token.Equals, id(name), value, range);
      const high = Node.createCallExpression(
        prop(prop(id(prefix), "lane"), "take_hi"),
        null,
        [],
        range,
      );
      const expressions: Expression[] = [
        assign(local.lo, call),
        assign(local.hi, high),
      ];
      if (initializer)
        expressions.push(
          Node.createIntegerLiteralExpression(i64_new(0), range),
        );
      return Node.createCommaExpression(expressions, range);
    };
    walk(body, (node) => {
      if (node instanceof VariableDeclaration && node.initializer) {
        const local = locals.get(node.name.text);
        if (local?.declaration !== node) return;
        const { initializer, type } = node;
        const value = write(local, initializer, true);
        if (!value) {
          failed.add(node.name.text);
          return;
        }
        undo.push(() => {
          node.initializer = initializer;
          node.type = type;
        });
        node.type = null;
        node.initializer = value;
        declarations.add(node.name);
      } else if (
        node instanceof ExpressionStatement &&
        node.expression instanceof BinaryExpression
      ) {
        const original = node.expression;
        if (
          original.operator !== Token.Equals ||
          !(original.left instanceof IdentifierExpression)
        )
          return;
        const local = locals.get(original.left.text);
        if (!local) return;
        const value = write(local, original.right, false);
        if (!value) {
          failed.add(original.left.text);
          return;
        }
        undo.push(() => {
          node.expression = original;
        });
        node.expression = value;
      } else if (node instanceof CallExpression) {
        let readsLocal = false;
        for (const arg of node.args)
          walk(arg, (child) => {
            if (child instanceof IdentifierExpression && locals.has(child.text))
              readsLocal = true;
          });
        if (!readsLocal) return;
        const { expression, args, typeArguments } = node;
        lower(node, locals);
        if (node.expression !== expression)
          undo.push(() => {
            node.expression = expression;
            node.args = args;
            node.typeArguments = typeArguments;
          });
      }
    });
    walk(body, (node) => {
      if (
        node instanceof IdentifierExpression &&
        locals.has(node.text) &&
        !declarations.has(node)
      )
        failed.add(node.text);
    });
    if (!failed.size) {
      for (const { lo, hi } of locals.values())
        body.statements.unshift(
          statement(`let ${lo}: u64 = 0, ${hi}: u64 = 0;`),
        );
      return locals.keys();
    }
    for (const restore of undo.reverse()) restore();
    reset();
    for (const name of failed) locals.delete(name);
  }
  return [];
}
