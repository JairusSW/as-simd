import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, Expression,
  ExpressionStatement, FunctionDeclaration, IdentifierExpression, IntegerLiteralExpression,
  Node, PropertyAccessExpression, ReturnStatement, Token, UnaryPrefixExpression, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";

function pureAddress(expr: Expression): boolean {
  return expr instanceof IdentifierExpression || expr instanceof IntegerLiteralExpression ||
    (expr instanceof BinaryExpression && [Token.Plus, Token.Minus, Token.Asterisk,
      Token.LessThan_LessThan].includes(expr.operator) && pureAddress(expr.left) && pureAddress(expr.right));
}

type Method = (expr: CallExpression) => string | undefined;

/** Replace widening midpoints before SIMD-free locals become boxed values. */
export function foldWordAverages(
  fn: FunctionDeclaration, injected: readonly string[], operation: Method, lane: Method, shift: Method,
): boolean {
  let changed = false;
  const references = new Map<string, number>();
  walk(fn.body!, expr => {
    if (expr instanceof IdentifierExpression)
      references.set(expr.text, (references.get(expr.text) ?? 0) + 1);
  });
  walk(fn.body!, block => {
    if (!(block instanceof BlockStatement)) return;
    const aliases = new Map<string, { value: Expression; statement: VariableStatement }>();
    for (let index = 0; index < block.statements.length; ++index) {
      const statement = block.statements[index];
      if (statement instanceof VariableStatement && statement.declarations.length === 1) {
        const declaration = statement.declarations[0];
        if (declaration.flags & CommonFlags.Const && declaration.initializer) {
          aliases.set(declaration.name.text, { value: declaration.initializer, statement });
          continue;
        }
      }
      const expr = statement instanceof ExpressionStatement ? statement.expression : undefined;
      const store = expr instanceof CallExpression && operation(expr) === "store" && expr.args.length === 2 &&
        pureAddress(expr.args[0]) ? expr : undefined;
      const value = store ? store.args[1] : statement instanceof ReturnStatement ? statement.value : null;
      const folded = value && matchAverage(value, aliases, references, lane, shift);
      aliases.clear();
      if (!folded) continue;
      const { bytes, signed, rounding, inputs, used } = folded;
      const ns = bytes ? "i8x16" : "i16x8";
      if (!injected.includes(ns) || ((signed || !rounding) && !injected.includes("v128"))) continue;
      if (!block.statements.slice(index - used.size, index).every(stmt => used.has(stmt))) continue;
      const range = value!.range;
      const id = (name: string) => Node.createIdentifierExpression(name, range);
      const call = (ns: string, method: string, args: Expression[]) =>
        Node.createCallExpression(Node.createPropertyAccessExpression(id(ns), id(method), range), null, args, range);
      const low = bytes ? 0x80 : 0x8000;
      // Complementing reverses the rounding direction. For signed inputs
      // combine that complement with the bias into unsigned lane order.
      const bias = (signed ? low : 0) ^ (rounding ? 0 : low * 2 - 1);
      const adjust = (value: Expression) => bias
        ? call("v128", "xor", [value, call(ns, "splat", [
          bias >= low
            ? Node.createUnaryPrefixExpression(Token.Minus, Node.createIntegerLiteralExpression(i64_new(low * 2 - bias), range), range)
            : Node.createIntegerLiteralExpression(i64_new(bias), range),
        ])])
        : value;
      const average = adjust(call(ns, "avgr_u", inputs.map(adjust)));
      if (store) store.args[1] = average;
      else (statement as ReturnStatement).value = average;
      block.statements.splice(index - used.size, used.size);
      index -= used.size;
      changed = true;
    }
  });
  return changed;
}

function matchAverage(
  expr: Expression,
  aliases: ReadonlyMap<string, { value: Expression; statement: VariableStatement }>,
  references: ReadonlyMap<string, number>, lane: Method, shift: Method,
) {
  const reads = new Map<string, Set<IdentifierExpression>>();
  const used = new Set<Node>();
  function call(value: Expression) {
    for (let depth = 0; depth < 6 && value instanceof IdentifierExpression; depth++) {
      const alias = aliases.get(value.text);
      if (!alias || alias.statement.range.end > value.range.start) return;
      const uses = reads.get(value.text) ?? new Set<IdentifierExpression>();
      uses.add(value);
      reads.set(value.text, uses);
      used.add(alias.statement);
      value = alias.value;
    }
    return value instanceof CallExpression ? value : undefined;
  }
  const root = call(expr);
  const narrow = root && /^narrow<([iu])(16|32)>$/.exec(lane(root) ?? "");
  if (!root || !narrow || root.args.length !== 2) return;
  const [, signedness, wide] = narrow;
  const bytes = wide === "16", signed = signedness === "i", width = bytes ? 8 : 16;
  const one = (expr: Expression) => expr instanceof IntegerLiteralExpression && i64_to_f64(expr.value) === 1;
  const pair = (expr: Expression, method: string) => {
    const op = call(expr);
    return op && op.args.length === 2 && lane(op) === method ? op.args : undefined;
  };
  function half(expr: Expression, part: string) {
    const divided = call(expr);
    if (!divided || shift(divided) !== `shr<${signedness}${wide}>` || !one(divided.args[1])) return;
    const sum = pair(divided.args[0], `add<i${wide}>`);
    if (!sum) return;
    const bias = call(sum[1]);
    const rounding = bias?.args.length === 1 && lane(bias) === `splat<i${wide}>` && one(bias.args[0]);
    const terms = rounding ? pair(sum[0], `add<i${wide}>`) : sum;
    if (!terms) return;
    const left = call(terms[0]), right = call(terms[1]);
    const extend = `extend_${part}<${signedness}${width}>`;
    if (!left || !right || lane(left) !== extend || lane(right) !== extend ||
        left.args.length !== 1 || right.args.length !== 1) return;
    const [a] = left.args, [b] = right.args;
    if (!(a instanceof IdentifierExpression) || !(b instanceof IdentifierExpression)) return;
    return { a, b, rounding: !!rounding };
  }
  const low = half(root.args[0], "low"), high = half(root.args[1], "high");
  if (!low || !high || low.rounding !== high.rounding ||
      !((low.a.text === high.a.text && low.b.text === high.b.text) ||
        (low.a.text === high.b.text && low.b.text === high.a.text))) return;
  if ([...reads].some(([name, uses]) => references.get(name) !== uses.size + 1)) return;
  return { bytes, signed, rounding: low.rounding, inputs: [low.a, low.b], used };
}
