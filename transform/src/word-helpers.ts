import {
  BinaryExpression,
  BlockStatement,
  CallExpression,
  CommonFlags,
  DecoratorKind,
  Expression,
  ExpressionStatement,
  FunctionDeclaration,
  IdentifierExpression,
  Node,
  ParameterKind,
  PropertyAccessExpression,
  ReturnStatement,
  Source,
  Token,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";

export type WordHelper = {
  params: string[];
  writes: { name: string; value: Expression }[];
  result: Expression;
  returnType: string;
};

function snapshot(expr: Expression): Expression {
  if (expr instanceof CallExpression)
    return Node.createCallExpression(snapshot(expr.expression), expr.typeArguments,
      expr.args.map(snapshot), expr.range);
  if (expr instanceof PropertyAccessExpression)
    return Node.createPropertyAccessExpression(snapshot(expr.expression), expr.property, expr.range);
  if (expr instanceof IdentifierExpression)
    return Node.createIdentifierExpression(expr.text, expr.range);
  return expr;
}

/** Record straight-line vector helpers before lowering mutates their bodies. */
export function wordHelpers(source: Source, resultTypes: readonly string[]): Map<string, WordHelper> {
  const helpers = new Map<string, WordHelper>();
  for (const candidate of source.statements) {
    if (!(candidate instanceof FunctionDeclaration) ||
        candidate.flags & (CommonFlags.Export | CommonFlags.Declare) ||
        candidate.typeParameters?.length ||
        candidate.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline) ||
        !(candidate.body instanceof BlockStatement)) continue;
    const returnType = resultTypes.find(type => simpleType(candidate.signature.returnType, type));
    if (!returnType) continue;
    const params = candidate.signature.parameters;
    if (!params.length || params.length > 4 ||
        params.some(p => p.parameterKind !== ParameterKind.Default ||
          !simpleType(p.type, "v128") || p.initializer)) continue;
    const body = candidate.body;
    const ret = body.statements.at(-1);
    if (!(ret instanceof ReturnStatement) || !ret.value) continue;

    const names = new Map(params.map(p => [p.name.text, true]));
    const writes: WordHelper["writes"] = [];
    const accepted = body.statements.slice(0, -1).every(stmt => {
      if (stmt instanceof VariableStatement) {
        for (const decl of stmt.declarations) {
          if (!decl.initializer || names.has(decl.name.text) ||
              (decl.type && !simpleType(decl.type, "v128")) ||
              !(decl.flags & (CommonFlags.Const | CommonFlags.Let))) return false;
          names.set(decl.name.text, !!(decl.flags & CommonFlags.Let));
          writes.push({ name: decl.name.text, value: snapshot(decl.initializer) });
        }
        return true;
      }
      const expr = stmt instanceof ExpressionStatement && stmt.expression;
      if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Equals ||
          !(expr.left instanceof IdentifierExpression) || !names.get(expr.left.text)) return false;
      writes.push({ name: expr.left.text, value: snapshot(expr.right) });
      return true;
    });
    if (accepted && writes.length <= 8) {
      helpers.set(candidate.name.text, {
        params: params.map(p => p.name.text),
        writes,
        result: snapshot(ret.value),
        returnType,
      });
    }
  }
  return helpers;
}
