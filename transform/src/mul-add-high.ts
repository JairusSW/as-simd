import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, DecoratorKind,
  Expression, ExpressionStatement, FunctionDeclaration, IdentifierExpression, ImportStatement,
  IntegerLiteralExpression, Node, ParameterNode, ParenthesizedExpression, Parser, ReturnStatement,
  Source, SourceKind, Token, Tokenizer, TypeParameterNode, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

const helperName = "__asSimdMulAddHighSmall";
const reserved = new Set(["u64", helperName]);
const literal = (expr: IntegerLiteralExpression) => i64_to_string(expr.value, true);
const commutative = new Set([Token.Plus, Token.Asterisk, Token.Ampersand]);

function key(op: Token, left: string, right: string): string {
  if (commutative.has(op) && left > right) [left, right] = [right, left];
  return `(${op} ${left} ${right})`;
}

const add = (a: string, b: string) => key(Token.Plus, a, b);
const mul = (a: string, b: string) => key(Token.Asterisk, a, b);
const low = (a: string) => key(Token.Ampersand, a, "4294967295");
const high = (a: string) => key(Token.GreaterThan_GreaterThan, a, "32");
const middle = add(mul(high("p0"), low("p1")), high(mul(low("p0"), low("p1"))));
const highProduct = add(add(mul(high("p0"), high("p1")), high(middle)),
  high(add(mul(low("p0"), high("p1")), low(middle))));
const product = mul("p0", "p1");
const highSum = add("high-product", `u64${key(Token.LessThan, add(product, "p2"), product)}`);

function bindings(source: Source): DeclarationStatement[] {
  return source.statements.flatMap(stmt => {
    if (stmt instanceof VariableStatement) return stmt.declarations;
    if (stmt instanceof DeclarationStatement) return [stmt];
    return stmt instanceof ImportStatement ? stmt.declarations ?? [] : [];
  });
}

function signature(fn: FunctionDeclaration, arity: number): fn is FunctionDeclaration & { body: BlockStatement } {
  return fn.body instanceof BlockStatement && !(fn.flags & ~CommonFlags.Export) && !fn.typeParameters?.length &&
    simpleType(fn.signature.returnType ?? undefined, "u64") &&
    !fn.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline || d.args?.length) &&
    fn.signature.parameters.length === arity &&
    fn.signature.parameters.every(param => !param.initializer && !reserved.has(param.name.text) &&
      simpleType(param.type, "u64")) &&
    new Set(fn.signature.parameters.map(param => param.name.text)).size === arity;
}

type Value = { key: string; type: "literal" | "u64" | "bool" };
type CallProof = (target: string, args: Value[]) => Value | undefined;

/** Expand only local integer expressions and calls with a known pure result. */
function resultKey(fn: FunctionDeclaration & { body: BlockStatement }, knownCall: CallProof): string | undefined {
  if (fn.body.statements.length > 14) return;
  const env = new Map<string, Value>(fn.signature.parameters.map((param, index) =>
    [param.name.text, { key: `p${index}`, type: "u64" }]));
  const writable = new Set<string>();
  const read = (expr: Expression, depth = 0): Value | undefined => {
    if (depth > 12) return;
    if (expr instanceof ParenthesizedExpression) return read(expr.expression, depth + 1);
    if (expr instanceof IntegerLiteralExpression) return { key: literal(expr), type: "literal" };
    if (expr instanceof IdentifierExpression) return env.get(expr.text);
    if (expr instanceof BinaryExpression) {
      if (!commutative.has(expr.operator) && expr.operator !== Token.GreaterThan_GreaterThan &&
          expr.operator !== Token.LessThan) return;
      const left = read(expr.left, depth + 1), right = read(expr.right, depth + 1);
      if (!left || !right || left.key.length + right.key.length > 4096 ||
          left.type === "bool" || right.type === "bool") return;
      if (left.type !== "u64" && (right.type !== "u64" || expr.operator === Token.GreaterThan_GreaterThan)) return;
      return { key: key(expr.operator, left.key, right.key), type: expr.operator === Token.LessThan ? "bool" : "u64" };
    }
    if (!(expr instanceof CallExpression) || !(expr.expression instanceof IdentifierExpression) ||
        expr.typeArguments?.length || expr.args.length > 3 || env.has(expr.expression.text)) return;
    const args: Value[] = [];
    for (const arg of expr.args) {
      const value = read(arg, depth + 1);
      if (!value) return;
      args.push(value);
    }
    if (expr.expression.text === "u64" && args.length === 1)
      return { key: `u64${args[0].key}`, type: "u64" };
    return knownCall(expr.expression.text, args);
  };
  for (const [index, stmt] of fn.body.statements.entries()) {
    if (stmt instanceof ReturnStatement && stmt.value && index === fn.body.statements.length - 1)
      return read(stmt.value)?.key;
    if (stmt instanceof VariableStatement) {
      for (const binding of stmt.declarations) {
        const name = binding.name.text;
        if (env.has(name) || reserved.has(name) || binding.decorators?.length || !binding.initializer ||
            (binding.flags !== CommonFlags.Let && binding.flags !== CommonFlags.Const) ||
            (binding.type && !simpleType(binding.type, "u64"))) return;
        const value = read(binding.initializer);
        // Preserve the width at inference boundaries. In particular, a
        // separately bound i32 literal is not a u64 limb mask.
        if (!value || (value.type !== "u64" && !(value.type === "literal" && binding.type))) return;
        env.set(name, { key: value.key, type: "u64" });
        if (binding.flags === CommonFlags.Let) writable.add(name);
      }
    } else if (stmt instanceof ExpressionStatement && stmt.expression instanceof BinaryExpression &&
        stmt.expression.operator === Token.Equals && stmt.expression.left instanceof IdentifierExpression &&
        writable.has(stmt.expression.left.text)) {
      const value = read(stmt.expression.right);
      if (value?.type !== "u64") return;
      env.set(stmt.expression.left.text, value);
    } else return;
  }
  return undefined;
}

const helper = `
@inline function ${helperName}(a: u64, b: u64, carry: u64): u64 {
  // b fits in one limb. The low product plus carry cannot overflow u64.
  const low = (a & 0xffffffff) * b + (carry & 0xffffffff);
  return (((a >> 32) * b) + (carry >> 32) + (low >> 32)) >> 32;
}
`;

function small(expr: Expression, multiplier?: bigint): boolean {
  if (!(expr instanceof IntegerLiteralExpression)) return false;
  const value = BigInt(literal(expr));
  return multiplier === undefined ? value >= 0n && value <= 0xffffffffn : value === multiplier;
}

export function specializeMulAddHigh(parser: Parser, multiplier?: bigint): boolean {
  const globals = parser.sources.flatMap(bindings);
  if (globals.some(binding => reserved.has(binding.name.text) &&
    binding.decorators?.some(d => d.decoratorKind === DecoratorKind.Global))) return false;
  const visible = new Map<Source, Map<string, FunctionDeclaration>>();
  for (const source of parser.sources) {
    if (bindings(source).some(binding => reserved.has(binding.name.text)) ||
        source.statements.some(stmt => stmt instanceof ImportStatement && stmt.namespaceName &&
          reserved.has(stmt.namespaceName.text))) continue;
    visible.set(source, new Map(source.statements.flatMap(stmt =>
      stmt instanceof FunctionDeclaration ? [[stmt.name.text, stmt]] : [])));
  }
  const paths = new Map(parser.sources.map(source => [source.internalPath, source]));
  for (const [source, names] of visible) {
    for (const stmt of source.statements) {
      if (!(stmt instanceof ImportStatement) || !stmt.declarations?.length) continue;
      const target = paths.get(stmt.internalPath);
      if (!target) continue;
      const exports = visible.get(target);
      for (const binding of stmt.declarations) {
        const fn = exports?.get(binding.foreignName.text);
        if (fn && target.statements.includes(fn) && fn.flags & CommonFlags.Export)
          names.set(binding.name.text, fn);
      }
    }
  }

  const products = new Set<FunctionDeclaration>();
  const sums = new Set<FunctionDeclaration>();
  for (const source of visible.keys()) {
    for (const stmt of source.statements) {
      if (stmt instanceof FunctionDeclaration && signature(stmt, 2) &&
          resultKey(stmt, () => undefined) === highProduct) products.add(stmt);
    }
  }
  if (!products.size) return false;
  for (const [source, names] of visible) {
    for (const stmt of source.statements) {
      if (!(stmt instanceof FunctionDeclaration) || !signature(stmt, 3)) continue;
      const result = resultKey(stmt, (target, args) => {
        const callee = names.get(target);
        const operands = args.map(arg => arg.key);
        if (callee && products.has(callee) && operands.length === 2 && operands.includes("p0") && operands.includes("p1"))
          return { key: "high-product", type: "u64" };
        return undefined;
      });
      if (result === highSum) sums.add(stmt);
    }
  }
  if (!sums.size) return false;

  let changed = false;
  for (const [owner, names] of visible) {
    const candidates = new Set([...names].filter(([, fn]) => sums.has(fn)).map(([name]) => name));
    if (!candidates.size) continue;
    const calls: CallExpression[] = [];
    for (const fn of owner.statements) {
      if (!(fn instanceof FunctionDeclaration) || !fn.body) continue;
      const shadowed = new Set<string>();
      const localCalls: CallExpression[] = [];
      walk(fn, node => {
        if (node !== fn && (node instanceof DeclarationStatement || node instanceof ParameterNode || node instanceof TypeParameterNode))
          shadowed.add(node.name.text);
        if (node instanceof CallExpression && node.expression instanceof IdentifierExpression &&
            candidates.has(node.expression.text) && node.args.length === 3 && !node.typeArguments?.length &&
            (small(node.args[0], multiplier) || small(node.args[1], multiplier))) localCalls.push(node);
      });
      if (!shadowed.has(helperName) && !shadowed.has("u64"))
        calls.push(...localCalls.filter(call => !shadowed.has((call.expression as IdentifierExpression).text)));
    }
    if (!calls.length) continue;
    const tokenizer = new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, helper));
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const declaration = parser.parseTopLevelStatement(tokenizer);
      if (!(declaration instanceof FunctionDeclaration)) continue;
      owner.statements.push(declaration);
      for (const call of calls) {
        call.expression = Node.createIdentifierExpression(helperName, call.expression.range);
        if (!small(call.args[1], multiplier)) [call.args[0], call.args[1]] = [call.args[1], call.args[0]];
      }
      changed = true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return changed;
}
