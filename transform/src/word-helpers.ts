import {
  BinaryExpression,
  BlockStatement,
  CallExpression,
  CommonFlags,
  DeclarationStatement,
  DecoratorKind,
  Expression,
  ExpressionStatement,
  FunctionDeclaration,
  IdentifierExpression,
  IfStatement,
  ImportStatement,
  IntegerLiteralExpression,
  Node,
  ParameterKind,
  ParenthesizedExpression,
  PropertyAccessExpression,
  ReturnStatement,
  Source,
  Statement,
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

/** Find boolean helpers whose every path compares the same two full vectors. */
export function wordEqualityHelpers(source: Source,
  operands: (result: Expression) => readonly Expression[] | undefined,
  aliases: ReadonlyMap<string, string> | undefined,
): Map<string, number> {
  const helpers = new Map<string, number>();
  const constants = new Set([...aliases ?? []].filter(([, value]) => /^-?\d+$/.test(value)).map(([name]) => name));
  for (const stmt of source.statements) {
    if (stmt instanceof DeclarationStatement) constants.delete(stmt.name.text);
    if (stmt instanceof VariableStatement) for (const decl of stmt.declarations) constants.delete(decl.name.text);
    if (stmt instanceof ImportStatement) {
      if (stmt.namespaceName) constants.delete(stmt.namespaceName.text);
      for (const decl of stmt.declarations ?? []) constants.delete(decl.name.text);
    }
  }
  for (const fn of source.statements) {
    if (!(fn instanceof FunctionDeclaration) || fn.flags & (CommonFlags.Export | CommonFlags.Declare) ||
        fn.typeParameters?.length || fn.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline) ||
        !(fn.body instanceof BlockStatement) || !simpleType(fn.signature.returnType, "bool")) continue;
    const params = fn.signature.parameters;
    if (params.length < 2 || params.length > 4 || params.some((p, index) =>
      p.parameterKind !== ParameterKind.Default || p.initializer ||
      !(index < 2 ? simpleType(p.type, "v128") : ["i32", "u32", "bool"].some(type => simpleType(p.type, type))))) continue;
    const vectors = new Set(params.slice(0, 2).map(p => p.name.text));
    const selectors = new Set(params.slice(2).map(p => p.name.text));
    const pure = (expr: Expression): boolean => {
      if (expr instanceof ParenthesizedExpression) return pure(expr.expression);
      if (expr instanceof IntegerLiteralExpression) return true;
      if (expr instanceof IdentifierExpression)
        return selectors.has(expr.text) || (!vectors.has(expr.text) && constants.has(expr.text));
      return expr instanceof BinaryExpression && (expr.operator === Token.Equals_Equals ||
        expr.operator === Token.Exclamation_Equals) && pure(expr.left) && pure(expr.right);
    };
    function returnsEqual(stmt: Statement): boolean {
      if (stmt instanceof BlockStatement) return stmt.statements.length === 1 && returnsEqual(stmt.statements[0]);
      if (!(stmt instanceof ReturnStatement) || !stmt.value) return false;
      const pair = operands(stmt.value);
      return !!pair && pair[0] instanceof IdentifierExpression && pair[1] instanceof IdentifierExpression &&
        pair[0].text !== pair[1].text && vectors.has(pair[0].text) && vectors.has(pair[1].text);
    }
    const statements = fn.body.statements;
    const last = statements.at(-1);
    if (last && returnsEqual(last) && statements.slice(0, -1).every(stmt =>
      stmt instanceof IfStatement && !stmt.ifFalse && pure(stmt.condition) && returnsEqual(stmt.ifTrue)))
      helpers.set(fn.name.text, params.length);
  }
  return helpers;
}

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
