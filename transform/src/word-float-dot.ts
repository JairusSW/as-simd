import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, Expression, ExpressionStatement, FloatLiteralExpression,
  FunctionDeclaration, IfStatement, IntegerLiteralExpression, ParenthesizedExpression, PropertyAccessExpression,
  ReturnStatement, Statement, Token, UnaryPostfixExpression, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";
import { wordLaneRead } from "./word-scalar-reads.js";
import { wordStreamName as name } from "./word-stream-loop.js";

function call(expr: Expression | null, ns: string, method: string, arity: number, type?: string): CallExpression | undefined {
  if (!(expr instanceof CallExpression) || !(expr.expression instanceof PropertyAccessExpression) ||
      expr.expression.property.text !== method || expr.args.length !== arity) return;
  const receiver = name(expr.expression.expression);
  const matches = receiver === ns && !expr.typeArguments?.length || type && receiver === "v128" &&
    expr.typeArguments?.length === 1 && simpleType(expr.typeArguments[0], type);
  return matches ? expr : undefined;
}

function literal(expr: Expression, value: number): boolean {
  return expr instanceof IntegerLiteralExpression && i64_to_f64(expr.value) === value;
}

function binary(stmt: Statement | undefined, op: Token): BinaryExpression | undefined {
  const expr = stmt instanceof ExpressionStatement ? stmt.expression : undefined;
  return expr instanceof BinaryExpression && expr.operator === op ? expr : undefined;
}

/** Lower a loop-carried strict float vector to scalar FP lanes without repacking it each round. */
export function lowerWordFloatDot(fn: FunctionDeclaration, prefix: string, injected: readonly string[],
  widths: readonly [number, number], parse: (text: string) => Statement,
): void {
  const body = fn.body;
  if (!(body instanceof BlockStatement) || body.statements.length !== 3 || fn.typeParameters?.length) return;
  const type = simpleType(fn.signature.returnType, "f32") ? "f32" :
    simpleType(fn.signature.returnType, "f64") ? "f64" : undefined;
  if (!type) return;
  const group = widths[type === "f32" ? 0 : 1];
  const ns = type === "f32" ? "f32x4" : "f64x2";
  const laneNamespace = injected.includes(ns) ? ns : "";
  const lanes = type === "f32" ? 4 : 2;
  const [init, loop, end] = body.statements;
  if (!(init instanceof VariableStatement) || init.declarations.length !== 1 ||
      !(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement) || loop.body.statements.length !== 3 ||
      !(end instanceof ReturnStatement) || !end.value) return;
  const decl = init.declarations[0];
  if (!(decl.flags & CommonFlags.Let) || (decl.type && !simpleType(decl.type, "v128"))) return;
  const splat = call(decl.initializer, laneNamespace, "splat", 1, type);
  const zero = splat?.args[0];
  if (!zero || !(literal(zero, 0) || zero instanceof FloatLiteralExpression && Object.is(zero.value, 0))) return;
  const acc = decl.name.text;
  const condition = loop.condition;
  if (!(condition instanceof UnaryPostfixExpression) || condition.operator !== Token.Minus_Minus) return;
  const count = name(condition.operand);
  const types = new Map(fn.signature.parameters.map(param => [param.name.text, param.type]));
  if (!count || count === acc || !simpleType(types.get(count), "u32")) return;

  const [update, moveA, moveB] = loop.body.statements;
  const set = binary(update, Token.Equals);
  if (!set || name(set.left) !== acc) return;
  const add = call(set.right, laneNamespace, "add", 2, type);
  if (!add || name(add.args[0]) !== acc) return;
  const mul = call(add.args[1], laneNamespace, "mul", 2, type);
  if (!mul) return;
  const pointer = (expr: Expression) => {
    const load = call(expr, "v128", "load", 1);
    const ptr = load && name(load.args[0]);
    return ptr && ptr !== acc && simpleType(types.get(ptr), "usize") ? ptr : undefined;
  };
  const x = pointer(mul.args[0]), y = pointer(mul.args[1]);
  if (!x || !y || x === y) return;
  const a: string = x, b: string = y;
  const cursors = [moveA, moveB].map(stmt => {
    const advance = binary(stmt, Token.Plus_Equals);
    return advance && literal(advance.right, 16) ? name(advance.left) : undefined;
  });
  if (!cursors.includes(a) || !cursors.includes(b)) return;

  const state = (lane: number) => `${prefix}DotLane${lane}`;
  // Keep the exact horizontal reduction tree, including its rounding points.
  function finish(expr: Expression, depth: number): string | undefined {
    if (depth > 16) return;
    if (expr instanceof ParenthesizedExpression) return finish(expr.expression, depth + 1);
    if (expr instanceof BinaryExpression && expr.operator === Token.Plus) {
      const left = finish(expr.left, depth + 1), right = finish(expr.right, depth + 1);
      return left && right ? `(${left} + ${right})` : undefined;
    }
    if (!(expr instanceof CallExpression)) return;
    const lane = wordLaneRead(expr, injected);
    return lane && lane.type === type && name(lane.input) === acc ? state(lane.lane) : undefined;
  }
  const result = finish(end.value, 0);
  if (!result) return;
  const indices = Array.from({ length: lanes }, (_, i) => i);
  function batch(blocks: number): string {
    const product = (i: number, lane: number) => `${prefix}DotProduct${i}_${lane}`;
    const loads = Array.from({ length: blocks }, (_, i) => {
      // Use a separate wrapping base for each whole vector and static
      // offsets inside that vector. A vector crossing memory end must trap.
      const base = (ptr: string) => i === 0 ? ptr : `(${ptr} + ${i * 16})`;
      return indices.map(lane => {
        const offset = lane * 16 / lanes;
        return `const ${product(i, lane)}: ${type} = load<${type}>(${base(a)}, ${offset}) * load<${type}>(${base(b)}, ${offset});`;
      }).join("\n");
    });
    const adds = indices.flatMap(lane => Array.from({ length: blocks }, (_, i) =>
      `${state(lane)} += ${product(i, lane)};`));
    return [...loads, ...adds, `${a} += ${blocks * 16}; ${b} += ${blocks * 16};`].join("\n");
  }
  const tiled = group > 1 ? `while (${count} >= ${group}) { ${batch(group)} ${count} -= ${group}; }` : "";
  const replacement = parse(`{ if (ASC_FEATURE_THREADS) {} else {
    ${indices.map(lane => `let ${state(lane)}: ${type} = 0;`).join("\n")}
    ${tiled}
    while (${count}--) { ${batch(1)} }
    return ${result};
  } }`) as BlockStatement;
  (replacement.statements[0] as IfStatement).ifTrue = body;
  fn.body = replacement;
}
