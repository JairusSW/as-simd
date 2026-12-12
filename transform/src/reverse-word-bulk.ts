import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, Expression,
  ExpressionStatement, ForStatement, FunctionDeclaration, IdentifierExpression, ImportStatement, IntegerLiteralExpression,
  Node, ParameterNode, ParenthesizedExpression, PropertyAccessExpression, Source, Statement, Token, UnaryPostfixExpression,
  TryStatement, UnaryPrefixExpression, VariableDeclaration, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
import { wordMapOffset } from "./word-map-fusion.js";
import { patternFillMinimum } from "./pattern-fill.js";

const builtins = new Set(["v128", "i8x16", "memory", "load", "u64", "u32", "usize", "u8", "i8"]);
const name = (expr: Expression) => expr instanceof IdentifierExpression ? expr.text : undefined;
const literal = (expr: Expression, value: number) =>
  expr instanceof IntegerLiteralExpression && i64_to_f64(expr.value) === value;

function method(expr: Expression, ns: string, member: string, arity: number): CallExpression | undefined {
  if (!(expr instanceof CallExpression) || expr.args.length !== arity || expr.typeArguments?.length) return;
  const property = expr.expression;
  if (property instanceof PropertyAccessExpression && name(property.expression) === ns &&
      property.property.text === member) return expr;
  return undefined;
}

function decrement(expr: Expression): string | undefined {
  if ((expr instanceof UnaryPrefixExpression || expr instanceof UnaryPostfixExpression) &&
      expr.operator === Token.Minus_Minus) return name(expr.operand);
  return undefined;
}

function expression(stmt: Statement): Expression | undefined {
  if (stmt instanceof ExpressionStatement) return stmt.expression;
  return undefined;
}

function stepBack(stmt: Statement, pointer: string): boolean {
  const expr = expression(stmt);
  return expr instanceof BinaryExpression && expr.operator === Token.Minus_Equals &&
    name(expr.left) === pointer && literal(expr.right, 16);
}

type WordBulkLoop = {
  count: string;
  dst: string;
  src?: string;
  byte?: string;
  record?: string;
  cursor?: "forward" | "backward";
  index?: string;
};

function baseOf(expr: Expression, count: string, offset?: string): string | undefined {
  if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus) return;
  const matches = (part: Expression) => {
    while (part instanceof ParenthesizedExpression) part = part.expression;
    return offset === undefined ? wordMapOffset(part, count) : name(part) === offset;
  };
  if (matches(expr.left)) return name(expr.right);
  if (matches(expr.right)) return name(expr.left);
  return undefined;
}

function backwardLoop(loop: WhileStatement, pointers: Set<string>, counts: Set<string>,
  scalars: Set<string>, records: Set<string>): WordBulkLoop | undefined {
  if (!(loop.body instanceof BlockStatement)) return;
  const statements = loop.body.statements.slice();
  if (statements.length < 1 || statements.length > 3) return;
  const post = loop.condition instanceof UnaryPostfixExpression ? decrement(loop.condition) : undefined;
  let count = post;
  if (count === undefined) {
    const condition = loop.condition;
    count = condition instanceof BinaryExpression && condition.operator === Token.Exclamation_Equals &&
      literal(condition.right, 0) ? name(condition.left) : name(condition);
    const first = expression(statements.shift()!);
    if (!count || !first || decrement(first) !== count) return;
  }
  if (!counts.has(count)) return;
  const last = expression(statements.pop()!);
  const store = last && method(last, "v128", "store", 2);
  if (!store) return;
  const [destination, value] = store.args;
  const load = method(value, "v128", "load", 1);
  let dst: string | undefined, src: string | undefined, cursors = false;
  const prepare = statements[0];
  if (!statements.length || (statements.length === 1 && prepare instanceof VariableStatement &&
      prepare.declarations.length === 1 && prepare.declarations[0].flags & CommonFlags.Const &&
      wordMapOffset(prepare.declarations[0].initializer, count))) {
    const offset = prepare instanceof VariableStatement ? prepare.declarations[0].name.text : undefined;
    dst = baseOf(destination, count, offset);
    src = load && baseOf(load.args[0], count, offset);
  } else if (post !== undefined) {
    dst = name(destination);
    src = load && name(load.args[0]);
    if (!dst || statements.length !== (load ? 2 : 1) || !stepBack(statements[0], dst) ||
        (load && (!src || src === dst || !stepBack(statements[1], src)))) return;
    cursors = true;
  } else return;
  if (!dst || !pointers.has(dst) || dst === count || (load && (!src || !pointers.has(src) || src === count)))
    return;
  const cursor = cursors ? "backward" : undefined;
  if (src) return { count, dst, src, cursor };
  const record = name(value);
  if (record && records.has(record)) return { count, dst, record, cursor };

  const splat = method(value, "i8x16", "splat", 1);
  if (!splat) return;
  const [valueArgument] = splat.args;
  const argument = valueArgument instanceof CallExpression && name(valueArgument.expression) === "u8" &&
    !valueArgument.typeArguments?.length && valueArgument.args.length === 1 ? valueArgument.args[0] : valueArgument;
  const scalar = name(argument);
  if (scalar && scalars.has(scalar) && scalar !== count && (!cursors || scalar !== dst))
    return { count, dst, byte: scalar, cursor };
  if (argument instanceof IntegerLiteralExpression)
    return { count, dst, byte: String(i64_to_f64(argument.value) & 255), cursor };
  return undefined;
}

function forwardPattern(loop: ForStatement | WhileStatement, pointers: Set<string>, counts: Set<string>,
  records: Set<string>): WordBulkLoop | undefined {
  const statements = loop.body instanceof BlockStatement ? loop.body.statements : [loop.body];
  const first = statements.length && expression(statements[0]);
  const store = first && method(first, "v128", "store", 2);
  if (!store) return;
  const [destination, value] = store.args;
  const record = name(value);
  if (!record || !records.has(record)) return;
  if (loop instanceof WhileStatement) {
    const count = loop.condition instanceof UnaryPostfixExpression ? decrement(loop.condition) : undefined;
    const dst = name(destination);
    if (!count || !counts.has(count) || !dst || !pointers.has(dst) || statements.length !== 2) return;
    const step = expression(statements[1]);
    if (step instanceof BinaryExpression && step.operator === Token.Plus_Equals &&
        name(step.left) === dst && literal(step.right, 16)) return { count, dst, record, cursor: "forward" };
    return;
  }
  const { initializer, condition, incrementor } = loop;
  if (initializer || statements.length !== 1 || !(condition instanceof BinaryExpression) ||
      condition.operator !== Token.LessThan ||
      !(incrementor instanceof UnaryPrefixExpression || incrementor instanceof UnaryPostfixExpression) ||
      incrementor.operator !== Token.Plus_Plus) return;
  const index = name(condition.left), count = name(condition.right);
  if (!index || !count || index === count || !counts.has(index) || !counts.has(count) ||
      name(incrementor.operand) !== index) return;
  const dst = baseOf(destination, index);
  if (dst && pointers.has(dst)) return { count, dst, record, index };
  return undefined;
}

function capturedVector(declaration: VariableDeclaration, injected: readonly string[]): boolean {
  if (!(declaration.flags & CommonFlags.Const)) return false;
  if (simpleType(declaration.type ?? undefined, "v128")) return true;
  const value = declaration.initializer;
  if (declaration.type || !(value instanceof CallExpression)) return false;
  if (method(value, "v128", "load", 1)) return true;
  if (["i8x16", "i16x8", "i32x4", "i64x2", "f32x4", "f64x2"].some(ns =>
    injected.includes(ns) && method(value, ns, "splat", 1))) return true;
  const ns = name(value.expression);
  return !!ns && /^i(8x16|16x8|32x4|64x2)$/.test(ns) && injected.includes(ns) &&
    value.args.length === Number(ns.split("x")[1]) && !value.typeArguments?.length;
}

export function lowerWordBulkLoops(source: Source, alias: string, parse: (text: string) => Statement,
  injected: readonly string[], modes: { reverse: boolean; patterns: boolean },
  globalAliases?: Iterable<string>): boolean {
  if (!injected.includes("v128") || (!source.text.includes("--") && !source.text.includes("for"))) return false;
  let shadowed = [...(globalAliases ?? [])].some(symbol => builtins.has(symbol));
  walk(source, node => {
    if (((node instanceof DeclarationStatement || node instanceof ParameterNode) && builtins.has(node.name.text)) ||
        (node instanceof ImportStatement && (builtins.has(node.namespaceName?.text ?? "") ||
          node.declarations?.some(decl => builtins.has(decl.name.text))))) shadowed = true;
  });
  if (shadowed) return false;

  let needsScratchImport = false;
  for (const fn of source.statements) {
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement)) continue;
    const pointers = new Set<string>(), counts = new Set<string>(), scalars = new Set<string>(), records = new Set<string>();
    const declarations = new Map<string, number>();
    const declaredAt = new Map<string, number>();
    for (const parameter of fn.signature.parameters) {
      const n = parameter.name.text;
      declarations.set(n, 1);
      if (simpleType(parameter.type, "usize")) pointers.add(n);
      if (simpleType(parameter.type, "u32")) counts.add(n);
      if (modes.patterns && simpleType(parameter.type, "v128")) records.add(n);
      if (["usize", "u32", "u8", "i8"].some(type => simpleType(parameter.type, type))) scalars.add(n);
    }
    const loopSites: { loop: WhileStatement | ForStatement; owner: BlockStatement }[] = [];
    let nested = false;
    walk(fn.body, (node, parent) => {
      if (node instanceof FunctionDeclaration || (node instanceof TryStatement && node.catchVariable))
        nested = true;
      if (node instanceof VariableDeclaration) {
        declarations.set(node.name.text, (declarations.get(node.name.text) ?? 0) + 1);
        pointers.delete(node.name.text);
        counts.delete(node.name.text);
        scalars.delete(node.name.text);
        records.delete(node.name.text);
      }
      if ((node instanceof WhileStatement || (modes.patterns && node instanceof ForStatement)) &&
          node.range.source === source && parent instanceof BlockStatement)
        loopSites.push({ loop: node, owner: parent });
    });
    if (nested) continue;
    for (const stmt of fn.body.statements) {
      if (!(stmt instanceof VariableStatement)) continue;
      for (const declaration of stmt.declarations) {
        const n = declaration.name.text;
        if (declarations.get(n) !== 1) continue;
        if (modes.patterns && capturedVector(declaration, injected)) {
          records.add(n);
          declaredAt.set(n, declaration.range.end);
        }
        if (declaration.flags & CommonFlags.Const) continue;
        // Explicitly typed pointer locals can carry end addresses.
        if (simpleType(declaration.type ?? undefined, "usize")) {
          pointers.add(n);
          declaredAt.set(n, declaration.range.end);
        }
        if (modes.patterns && simpleType(declaration.type ?? undefined, "u32")) {
          counts.add(n);
          declaredAt.set(n, declaration.range.end);
        }
      }
    }
    for (const { loop, owner } of loopSites) {
      const backward = loop instanceof WhileStatement ? backwardLoop(loop, pointers, counts, scalars, records) : undefined;
      const plan = backward ?? (modes.patterns ? forwardPattern(loop, pointers, counts, records) : undefined);
      if (!plan || (!plan.record && !modes.reverse) ||
          (!plan.src && !plan.record && !injected.includes("i8x16"))) continue;
      const { count, dst, src, byte, cursor, record, index } = plan;
      if ([count, dst, src, record, index].some(binding =>
        binding && (declaredAt.get(binding) ?? 0) > loop.range.start)) continue;
      const span = alias + "Span", limit = alias + "Limit";
      const d = alias + "Dst", s = alias + "Src";
      const fits = (pointer: string) => cursor === "backward"
        ? `${pointer} >= ${span} && u64(${pointer}) <= ${limit}`
        : `u64(${pointer}) + ${index ? `(u64(${count}) << 4)` : span} <= ${limit}`;
      const bounds = src ? `${fits(dst)} && ${fits(src)}` : fits(dst);
      const direction = src ? `&& (${d} >= ${s} || ${s} - ${d} >= ${span})` : "";
      const address = (pointer: string) => cursor === "backward" ? `${pointer} - ${span}` :
        index ? `${pointer} + (usize(${index}) << 4)` : pointer;
      const filled = alias + "Filled", left = alias + "Left", chunk = alias + "Chunk";
      const operation = record ? `v128.store(${d}, ${record});
        let ${filled}: usize = 16;
        while (${filled} < ${span}) {
          const ${left} = ${span} - ${filled};
          const ${chunk} = ${left} < ${filled} ? ${left} : ${filled};
          memory.copy(${d} + ${filled}, ${d}, ${chunk});
          ${filled} += ${chunk};
        }` : src ? `memory.copy(${d}, ${s}, ${span});` : `memory.fill(${d}, u8(${byte}), ${span});`;
      const minimum = record ? patternFillMinimum / 16 : 64;
      const remaining = index ? `${count} - ${index}` : count;
      const eligible = index ? `${index} < ${count} && ${remaining} >= ${minimum}` : `${count} >= ${minimum}`;
      const advance = cursor === "backward" ? `${dst} = ${d}; ${src ? `${src} = ${s};` : ""}` :
        cursor === "forward" ? `${dst} += ${span};` : "";
      const fast = parse(`if (${eligible} && ${count} <= 0x0fffffff) {
        const ${span}: usize = usize(${remaining}) << 4;
        const ${limit}: u64 = u64(memory.size()) << 16;
        const ${d}: usize = ${address(dst)};
        ${src ? `const ${s}: usize = ${address(src)};` : ""}
        if (${bounds} ${direction}) {
          ${operation}
          ${record ? "" : `${alias}.remember(load<u64>(${d}, 8));`}
          ${advance}
          ${index ? `${index} = ${count};` : `${count} = 0;`}
        }
      }`);
      owner.statements.splice(owner.statements.indexOf(loop), 0, fast);
      if (!record) needsScratchImport = true;
    }
  }
  return needsScratchImport;
}
