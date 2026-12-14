import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, Expression, ExpressionStatement,
  FunctionDeclaration, IdentifierExpression, IfStatement, Node, ParenthesizedExpression,
  PropertyAccessExpression, Statement, Token, VariableDeclaration, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { saturatedBias } from "./saturated-bias.js";
import { simpleType, walk } from "./source-tree.js";
import { wordFor, wordMapOffset } from "./word-map-fusion.js";
import { wordBiasChain } from "./word-saturated-bias.js";

const name = (expr: Expression | null) => expr instanceof IdentifierExpression ? expr.text : undefined;

function call(expr: Expression | undefined, method: string, count: number) {
  return expr instanceof CallExpression && !expr.typeArguments?.length && expr.args.length === count &&
    expr.expression instanceof PropertyAccessExpression && name(expr.expression.expression) === "v128" &&
    expr.expression.property.text === method ? expr : undefined;
}

function biasMap(loop: Statement, pointers: ReadonlySet<string>, counts: ReadonlySet<string>,
  method: (call: CallExpression) => string | undefined) {
  const form = wordFor(loop, true);
  if (!form || !counts.has(form.blocks) || form.statements.length > 2) return;
  let offset: string | undefined;
  if (form.statements.length === 2) {
    const first = form.statements[0];
    const decl = first instanceof VariableStatement && first.declarations.length === 1 ? first.declarations[0] : undefined;
    if (!decl || !(decl.flags & CommonFlags.Const) || !wordMapOffset(decl.initializer, form.i)) return;
    offset = decl.name.text;
  }
  const last = form.statements.at(-1);
  const store = call(last instanceof ExpressionStatement ? last.expression : undefined, "store", 2);
  if (!store || !(store.args[1] instanceof CallExpression)) return;
  const chain = wordBiasChain(store.args[1], method);
  const load = chain && call(chain.input, "load", 1);
  if (!chain || !load) return;
  const address = (expr: Expression) => {
    while (expr instanceof ParenthesizedExpression) expr = expr.expression;
    if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus) return;
    for (const [base, delta] of [[expr.left, expr.right], [expr.right, expr.left]]) {
      const pointer = name(base);
      if (!pointer || !pointers.has(pointer)) continue;
      let shift = delta;
      while (shift instanceof ParenthesizedExpression) shift = shift.expression;
      if (offset !== undefined ? name(shift) === offset : wordMapOffset(shift, form.i)) return pointer;
    }
    return undefined;
  };
  const src = address(load.args[0]), dst = address(store.args[0]);
  return src && dst ? { ...chain, src, dst, blocks: form.blocks } : undefined;
}

type BiasMap = NonNullable<ReturnType<typeof biasMap>>;
type Plan = NonNullable<ReturnType<typeof saturatedBias>>;

function body(first: BiasMap, plan: Plan, prefix: string, helper: string, width: number): string {
  const { bits, signed, type } = first;
  const spread = (value: number) => {
    const unit = 0xffffffffffffffffn / ((1n << BigInt(bits)) - 1n);
    return `u64(0x${(unit * BigInt.asUintN(bits, BigInt(value))).toString(16)})`;
  };
  const program = (word: string) => {
    if ("constant" in plan) return spread(plan.constant);
    const lower = plan.steps.find(step => step.op === "max");
    const upper = plan.steps.find(step => step.op === "min");
    if (lower && upper) word = `${prefix}.uniformClampWord<${type}>(${word}, ${spread(lower.value)}, ${spread(upper.value)})`;
    else if (lower || upper) word = `${prefix}.uniformExtremumWord<${type}, ${lower ? "bool" : "i32"}>(${word}, ${spread((lower ?? upper)!.value)})`;
    const shift = plan.steps.find(step => step.op.startsWith("add") || step.op === "sub_sat");
    if (!shift) return word;
    if (shift.op === "add") return `${prefix}.wrappingBiasWord<${type}>(${word}, ${spread(shift.value)})`;
    const delta = shift.op === "sub_sat" ? -shift.value : shift.value;
    const top = spread(2 ** (bits - 1));
    const input = signed ? `(${word} ^ ${top})` : word;
    const result = `${prefix}.uniformSaturationWord<${type}, ${delta < 0 ? "bool" : "i32"}>(${input}, ${spread(Math.abs(delta))})`;
    return signed ? `(${result} ^ ${top})` : result;
  };
  const emit = (count: number) => {
    const loads: string[] = [], stores: string[] = [];
    for (let i = 0; i < count; i++) {
      const offset = 16 * i;
      if (!("constant" in plan)) loads.push(
        `const lo${i} = ${prefix}.low(src + ${offset}); const hi${i} = ${prefix}.high(src + ${offset});`);
      stores.push(`${prefix}.write(dst + ${offset}, ${program(`lo${i}`)}, ${program(`hi${i}`)});`);
    }
    return [...loads, ...stores].join("\n");
  };
  return `@noinline function ${helper}(dst: usize, src: usize, blocks: u32): bool {
    const bytes = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    const inputEnd = u64(src) + bytes;
    if (inputEnd > limit || u64(dst) + bytes > limit ||
        (dst > src && u64(dst) < inputEnd)) return false;
    ${width > 1 ? `while (blocks >= ${width}) {
      ${emit(width)}
      dst += ${16 * width}; src += ${16 * width}; blocks -= ${width};
    }` : ""}
    while (blocks != 0) {
      ${emit(1)}
      dst += 16; src += 16; --blocks;
    }
    return true;
  }`;
}

export function fuseWordBiasMaps(fn: FunctionDeclaration, prefix: string, definitions: string[],
  parse: (text: string) => Statement, method: (call: CallExpression) => string | undefined, width: number): void {
  if (!(fn.body instanceof BlockStatement)) return;
  const pointers = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "usize")).map(p => p.name.text));
  const counts = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "u32")).map(p => p.name.text));
  walk(fn.body, node => {
    if (node instanceof VariableDeclaration) {
      pointers.delete(node.name.text);
      counts.delete(node.name.text);
    }
  });
  const statements = fn.body.statements;
  for (let start = 0; start + 1 < statements.length; start++) {
    const first = biasMap(statements[start], pointers, counts, method);
    if (!first) continue;
    let end = start + 1;
    const offsets = first.offsets.slice();
    for (; end < statements.length; end++) {
      const next = biasMap(statements[end], pointers, counts, method);
      if (!next || next.src !== first.dst || next.dst !== first.dst ||
          next.blocks !== first.blocks || next.type !== first.type) break;
      offsets.unshift(...next.offsets);
    }
    if (end === start + 1) continue;
    const plan = saturatedBias(first.bits, first.signed, offsets);
    if (!plan) continue;
    const helper = `${prefix}BiasMap${definitions.length}`;
    definitions.push(body(first, plan, prefix, helper, width));
    const branch = parse(`if (!${helper}(${first.dst}, ${first.src}, ${first.blocks})) {}`) as IfStatement;
    // Keep the original pass ordering if overlap or a trap exposes an
    // intermediate version of the destination.
    branch.ifTrue = Node.createBlockStatement(statements.slice(start, end), statements[start].range);
    statements.splice(start, end - start, branch);
  }
}
