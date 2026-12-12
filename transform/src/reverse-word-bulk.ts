import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, Expression,
  ExpressionStatement, FunctionDeclaration, IdentifierExpression, ImportStatement, IntegerLiteralExpression,
  Node, ParameterNode, PropertyAccessExpression, Source, Statement, Token, UnaryPostfixExpression,
  TryStatement, UnaryPrefixExpression, VariableDeclaration, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
import { wordMapOffset } from "./word-map-fusion.js";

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

type BackwardCopy = { count: string; dst: string; src?: string; byte?: string; cursors: boolean };

function backwardLoop(loop: WhileStatement, pointers: Set<string>, counts: Set<string>,
  scalars: Set<string>): BackwardCopy | undefined {
  if (!(loop.body instanceof BlockStatement)) return;
  const statements = loop.body.statements.slice();
  if (statements.length < 2 || statements.length > 3) return;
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
  if (statements.length === 1 && prepare instanceof VariableStatement &&
      prepare.declarations.length === 1 && prepare.declarations[0].flags & CommonFlags.Const &&
      wordMapOffset(prepare.declarations[0].initializer, count)) {
    const index = prepare.declarations[0].name.text;
    const base = (expr: Expression) => {
      if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus) return;
      if (name(expr.left) === index) return name(expr.right);
      if (name(expr.right) === index) return name(expr.left);
      return undefined;
    };
    dst = base(destination);
    src = load && base(load.args[0]);
  } else if (post !== undefined) {
    dst = name(destination);
    src = load && name(load.args[0]);
    if (!dst || statements.length !== (load ? 2 : 1) || !stepBack(statements[0], dst) ||
        (load && (!src || src === dst || !stepBack(statements[1], src)))) return;
    cursors = true;
  } else return;
  if (!dst || !pointers.has(dst) || dst === count || (load && (!src || !pointers.has(src) || src === count)))
    return;
  if (src) return { count, dst, src, cursors };

  const splat = method(value, "i8x16", "splat", 1);
  if (!splat) return;
  const [valueArgument] = splat.args;
  const argument = valueArgument instanceof CallExpression && name(valueArgument.expression) === "u8" &&
    !valueArgument.typeArguments?.length && valueArgument.args.length === 1 ? valueArgument.args[0] : valueArgument;
  const scalar = name(argument);
  if (scalar && scalars.has(scalar) && scalar !== count && (!cursors || scalar !== dst))
    return { count, dst, byte: scalar, cursors };
  if (argument instanceof IntegerLiteralExpression)
    return { count, dst, byte: String(i64_to_f64(argument.value) & 255), cursors };
  return undefined;
}

export function lowerBackwardWordLoops(source: Source, alias: string, parse: (text: string) => Statement,
  injected: readonly string[], globalAliases?: Iterable<string>): boolean {
  if (!injected.includes("v128") || !source.text.includes("while") || !source.text.includes("--")) return false;
  let shadowed = [...(globalAliases ?? [])].some(symbol => builtins.has(symbol));
  walk(source, node => {
    if (((node instanceof DeclarationStatement || node instanceof ParameterNode) && builtins.has(node.name.text)) ||
        (node instanceof ImportStatement && (builtins.has(node.namespaceName?.text ?? "") ||
          node.declarations?.some(decl => builtins.has(decl.name.text))))) shadowed = true;
  });
  if (shadowed) return false;

  let changed = false;
  for (const fn of source.statements) {
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement)) continue;
    const pointers = new Set<string>(), counts = new Set<string>(), scalars = new Set<string>();
    const declarations = new Map<string, number>();
    const declaredAt = new Map<string, number>();
    for (const parameter of fn.signature.parameters) {
      const n = parameter.name.text;
      declarations.set(n, 1);
      if (simpleType(parameter.type, "usize")) pointers.add(n);
      if (simpleType(parameter.type, "u32")) counts.add(n);
      if (["usize", "u32", "u8", "i8"].some(type => simpleType(parameter.type, type))) scalars.add(n);
    }
    const loopSites: { loop: WhileStatement; owner: BlockStatement }[] = [];
    let nested = false;
    walk(fn.body, (node, parent) => {
      if (node instanceof FunctionDeclaration || (node instanceof TryStatement && node.catchVariable))
        nested = true;
      if (node instanceof VariableDeclaration) {
        declarations.set(node.name.text, (declarations.get(node.name.text) ?? 0) + 1);
        pointers.delete(node.name.text);
        counts.delete(node.name.text);
        scalars.delete(node.name.text);
      }
      if (node instanceof WhileStatement && node.range.source === source && parent instanceof BlockStatement)
        loopSites.push({ loop: node, owner: parent });
    });
    if (nested) continue;
    for (const stmt of fn.body.statements) {
      if (!(stmt instanceof VariableStatement)) continue;
      for (const declaration of stmt.declarations) {
        const n = declaration.name.text;
        if (declarations.get(n) !== 1 || declaration.flags & CommonFlags.Const) continue;
        // Explicitly typed pointer locals can carry end addresses.
        if (simpleType(declaration.type ?? undefined, "usize")) {
          pointers.add(n);
          declaredAt.set(n, declaration.range.end);
        }
      }
    }
    for (const { loop, owner } of loopSites) {
      const plan = backwardLoop(loop, pointers, counts, scalars);
      if (!plan || (!plan.src && !injected.includes("i8x16"))) continue;
      const { count, dst, src, byte, cursors } = plan;
      if ((declaredAt.get(dst) ?? 0) > loop.range.start ||
          (src && (declaredAt.get(src) ?? 0) > loop.range.start)) continue;
      const span = alias + "Span", limit = alias + "Limit";
      const d = alias + "Dst", s = alias + "Src";
      const fits = (pointer: string) => cursors
        ? `${pointer} >= ${span} && u64(${pointer}) <= ${limit}`
        : `u64(${pointer}) + ${span} <= ${limit}`;
      const bounds = src ? `${fits(dst)} && ${fits(src)}` : fits(dst);
      const direction = src ? `&& (${d} >= ${s} || ${s} - ${d} >= ${span})` : "";
      const address = (pointer: string) => cursors ? `${pointer} - ${span}` : pointer;
      const operation = src ? `memory.copy(${d}, ${s}, ${span});` : `memory.fill(${d}, u8(${byte}), ${span});`;
      // The final original load or splat would publish this destination word.
      const fast = parse(`if (${count} >= 64 && ${count} <= 0x0fffffff) {
        const ${span}: usize = usize(${count}) << 4;
        const ${limit}: u64 = u64(memory.size()) << 16;
        const ${d}: usize = ${address(dst)};
        ${src ? `const ${s}: usize = ${address(src)};` : ""}
        if (${bounds} ${direction}) {
          ${operation}
          ${alias}.remember(load<u64>(${d}, 8));
          ${cursors ? `${dst} = ${d}; ${src ? `${src} = ${s};` : ""}` : ""}
          ${count} = 0;
        }
      }`);
      owner.statements.splice(owner.statements.indexOf(loop), 0, fast);
      changed = true;
    }
  }
  return changed;
}
