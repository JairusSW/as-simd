import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, Expression, ExpressionStatement, FunctionDeclaration,
  IdentifierExpression, ImportStatement, IntegerLiteralExpression, Node, ParameterNode, PropertyAccessExpression,
  Source, Token, VariableDeclaration, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { genericLaneType, simpleType, walk } from "./source-tree.js";

const widths = new Map([["i8x16", 1], ["i16x8", 2], ["i32x4", 4], ["i64x2", 8]]);
const floatWidths = new Map([["f32x4", 4], ["f64x2", 8]]);
const reserved = new Set(["v128", ...widths.keys(), ...floatWidths.keys()]);

function intrinsic(expr: Expression): string | undefined {
  if (!(expr instanceof CallExpression) || !(expr.expression instanceof PropertyAccessExpression) ||
      !(expr.expression.expression instanceof IdentifierExpression)) return;
  return expr.expression.expression.text + "." + expr.expression.property.text;
}

function vectorWidth(expr: CallExpression, method: "add" | "shuffle" | "splat"): number | undefined {
  const op = intrinsic(expr);
  if (!op?.endsWith("." + method)) return;
  const ns = op.slice(0, -method.length - 1);
  if (ns === "v128") {
    const type = genericLaneType(expr);
    if (type && (method !== "add" || type[0] !== "f")) return Number(type.slice(1)) / 8;
    return;
  }
  if (expr.typeArguments?.length) return;
  return widths.get(ns) ?? (method !== "add" ? floatWidths.get(ns) : undefined);
}

function literal(expr: Expression): number | undefined {
  return expr instanceof IntegerLiteralExpression ? i64_to_f64(expr.value) : undefined;
}

function shuffle(expr: Expression) {
  if (!(expr instanceof CallExpression)) return;
  const width = vectorWidth(expr, "shuffle");
  if (!width || expr.args.length !== 16 / width + 2) return;
  const mask = expr.args.slice(2).map(literal);
  if (mask.every(index => index !== undefined && index >= 0 && index < 32 / width)) {
    const bytes = (mask as number[]).flatMap(index => Array.from({ length: width }, (_, i) => index * width + i));
    return { left: expr.args[0], right: expr.args[1], mask: bytes };
  }
  return undefined;
}

type Stage = {
  name: IdentifierExpression;
  target: VariableDeclaration | BinaryExpression;
  value: CallExpression;
};

function stage(block: BlockStatement, i: number): Stage | undefined {
  const statement = block.statements[i];
  if (statement instanceof VariableStatement && statement.declarations.length === 1) {
    const [decl] = statement.declarations;
    if ((decl.flags & (CommonFlags.Const | CommonFlags.Let)) &&
        (!decl.type || simpleType(decl.type, "v128")) && decl.initializer instanceof CallExpression)
      return { name: decl.name, target: decl, value: decl.initializer };
  } else if (statement instanceof ExpressionStatement) {
    const expr = statement.expression;
    if (expr instanceof BinaryExpression && expr.operator === Token.Equals &&
        expr.left instanceof IdentifierExpression && expr.right instanceof CallExpression)
      return { name: expr.left, target: expr, value: expr.right };
  }
  return undefined;
}

function replace(stage: Stage, value: Expression): void {
  if (stage.target instanceof VariableDeclaration) stage.target.initializer = value;
  else stage.target.right = value;
}

function zeroLiteral(expr: Expression | null): boolean {
  return expr instanceof CallExpression && !!vectorWidth(expr, "splat") &&
    expr.args.length === 1 && literal(expr.args[0]) === 0;
}

function reads(expr: Expression, name: string): boolean {
  return expr instanceof IdentifierExpression && expr.text === name;
}

function byteShuffle(left: Expression, right: Expression, mask: number[], context: CallExpression): CallExpression {
  const range = context.range;
  const target = Node.createPropertyAccessExpression(
    Node.createIdentifierExpression("i8x16", range), Node.createIdentifierExpression("shuffle", range), range);
  return Node.createCallExpression(target, null,
    [left, right, ...mask.map(index => Node.createIntegerLiteralExpression(i64_new(index), range))], range);
}

function zeroBytes(context: CallExpression): CallExpression {
  const range = context.range;
  const target = Node.createPropertyAccessExpression(
    Node.createIdentifierExpression("i8x16", range), Node.createIdentifierExpression("splat", range), range);
  return Node.createCallExpression(target, null, [Node.createIntegerLiteralExpression(i64_new(0), range)], range);
}

/** Keep the previous result off the critical path of a local inclusive scan. */
export function schedulePrefixCarries(source: Source, aliases?: ReadonlyMap<string, string>, contiguous = false,
  normalize = true): number {
  if (!source.text.includes("shuffle")) return 0;
  if (aliases && [...aliases].some(([from, to]) => reserved.has(from) || reserved.has(to))) return 0;
  let shadowed = false;
  for (const stmt of source.statements) walk(stmt, node => {
    if (((node instanceof DeclarationStatement || node instanceof ParameterNode) && reserved.has(node.name.text)) ||
        (node instanceof ImportStatement && (reserved.has(node.namespaceName?.text ?? "") ||
          node.declarations?.some(decl => reserved.has(decl.name.text)))) ||
        (node instanceof FunctionDeclaration && node.typeParameters?.some(param => reserved.has(param.name.text))))
      shadowed = true;
  });
  if (shadowed) return 0;
  let rewrites = 0;
  for (const stmt of source.statements) {
    if (!(stmt instanceof FunctionDeclaration) || !stmt.body) continue;
    const references = new Map<string, number>();
    const parents = new WeakMap<Node, Node>();
    const locals = new Map<string, { declaration: VariableDeclaration; scope: BlockStatement } | undefined>(
      stmt.signature.parameters.map(param => [param.name.text, undefined]));
    let nested = false;
    walk(stmt.body, (node, parent) => {
      if (parent) parents.set(node, parent);
      if (node instanceof FunctionDeclaration) nested = true;
      if (node instanceof IdentifierExpression)
        references.set(node.text, (references.get(node.text) ?? 0) + 1);
      if (node instanceof VariableDeclaration) {
        const name = node.name.text;
        const scope = parent instanceof VariableStatement && parents.get(parent);
        locals.set(name, !locals.has(name) && scope instanceof BlockStatement ? { declaration: node, scope } : undefined);
      }
    });
    if (nested) continue;
    const binding = (expr: IdentifierExpression): VariableDeclaration | undefined => {
      const local = locals.get(expr.text);
      if (local && expr.range.start >= local.declaration.range.end && expr.range.end <= local.scope.range.end)
        return local.declaration;
      return undefined;
    };
    const zero = (expr: Expression): boolean => {
      if (!(expr instanceof IdentifierExpression)) return zeroLiteral(expr);
      const decl = binding(expr);
      return !!decl && (decl.flags & CommonFlags.Const) !== 0 && zeroLiteral(decl.initializer);
    };
    walk(stmt.body, block => {
      if (!(block instanceof BlockStatement)) return;
      for (let i = 0; i < block.statements.length; ++i) {
        const first = stage(block, i);
        if (!first) continue;
        const add = first.value;
        if (add.args.length !== 2) continue;
        const xor = intrinsic(add) === "v128.xor" && !add.typeArguments?.length;
        const width = xor ? 1 : vectorWidth(add, "add");
        if (!width) continue;
        const sameOp = (step: CallExpression) => xor
          ? intrinsic(step) === "v128.xor" && !step.typeArguments?.length : width === vectorWidth(step, "add");
        const swap = add.args[1] instanceof IdentifierExpression;
        const input = add.args[swap ? 1 : 0];
        const incoming = shuffle(add.args[swap ? 0 : 1]);
        if (!incoming || !zero(incoming.right) || !(incoming.left instanceof IdentifierExpression) ||
            incoming.left.text === first.name.text) continue;
        const stride = 16 - incoming.mask[0];
        if (stride < width || stride > 8 || stride % width ||
            !incoming.mask.every((index, lane) => lane < stride ? index === 16 - stride + lane : index >= 16)) continue;
        const mutable = first.target instanceof BinaryExpression ||
          stage(block, i + 1)?.target instanceof BinaryExpression;
        if (mutable && (first.target instanceof BinaryExpression
          ? !((binding(first.name)?.flags ?? 0) & CommonFlags.Let)
          : !(first.target.flags & CommonFlags.Let))) continue;
        let last = first, cursor = i;
        const shifts: { call: CallExpression; argument: number; zero: Expression;
          input: Expression; offset: number; mask: number[] }[] = [];
        for (let offset = stride; offset < 16; offset *= 2) {
          if (!mutable && references.get(last.name.text) !== 3) break;
          const next = stage(block, cursor + 1);
          if (!next || next.name.text === incoming.left.text) break;
          if (mutable ? !(next.target instanceof BinaryExpression) || next.name.text !== first.name.text :
            !(next.target instanceof VariableDeclaration)) break;
          const step = next.value;
          if (!sameOp(step) || step.args.length !== 2) break;
          const argument = reads(step.args[0], last.name.text) ? 1 : reads(step.args[1], last.name.text) ? 0 : -1;
          const shifted = argument < 0 ? undefined : shuffle(step.args[argument]);
          if (!shifted || !zero(shifted.left) || !reads(shifted.right, last.name.text) ||
              !shifted.mask.every((index, lane) => lane < offset ? index < 16 : index === 16 + lane - offset)) break;
          if (contiguous || normalize)
            shifts.push({ call: step, argument, zero: shifted.left, input: shifted.right, offset, mask: shifted.mask });
          last = next;
          ++cursor;
        }
        if (2 ** (cursor - i) * stride < 16) continue;

        // Adjacent assignments overwrite the accumulator before anything
        // else can read it. Repeat the previous block's last channel group.
        replace(first, input);
        for (const { call, argument, zero, input, offset, mask } of shifts) {
          // Keep equivalent source forms visible to the constant hoister.
          // The optional contiguous mask can also lower to one extraction.
          const shifted = byteShuffle(normalize ? zeroBytes(call) : zero, input,
            contiguous ? mask.map((_, i) => 16 - offset + i) :
              normalize ? mask.map((index, i) => i < offset ? 0 : index) : mask, call);
          if (normalize) call.args = [call.args[1 - argument], shifted];
          else call.args[argument] = shifted;
        }
        const repeat = byteShuffle(incoming.left, Node.createIdentifierExpression(incoming.left.text, incoming.left.range),
          incoming.mask.map((_, lane) => 16 - stride + lane % stride), add);
        replace(last, Node.createCallExpression(add.expression, add.typeArguments, [last.value, repeat], add.range));
        rewrites++;
        i = cursor;
      }
    });
  }
  return rewrites;
}
