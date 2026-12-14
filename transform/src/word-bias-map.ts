import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, Expression, ExpressionStatement,
  FunctionDeclaration, IdentifierExpression, IfStatement, Node, ParenthesizedExpression,
  PropertyAccessExpression, Statement, Token, VariableDeclaration, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { saturatedBias } from "./saturated-bias.js";
import { simpleType, walk } from "./source-tree.js";
import { wordFor, wordMapOffset } from "./word-map-fusion.js";
import { wordBiasChain } from "./word-saturated-bias.js";
import { biasMeter, type WordBiasMeter, type WordBiasMeterMode } from "./word-bias-meter.js";

const name = (expr: Expression | null) => expr instanceof IdentifierExpression ? expr.text : undefined;

function call(expr: Expression | undefined, method: string, count: number) {
  return expr instanceof CallExpression && !expr.typeArguments?.length && expr.args.length === count &&
    expr.expression instanceof PropertyAccessExpression && name(expr.expression.expression) === "v128" &&
    expr.expression.property.text === method ? expr : undefined;
}

function address(expr: Expression, pointers: ReadonlySet<string>, index: string, offset?: string) {
  while (expr instanceof ParenthesizedExpression) expr = expr.expression;
  if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus) return;
  for (const [base, delta] of [[expr.left, expr.right], [expr.right, expr.left]]) {
    const pointer = name(base);
    if (!pointer || !pointers.has(pointer)) continue;
    let shift = delta;
    while (shift instanceof ParenthesizedExpression) shift = shift.expression;
    if (offset !== undefined ? name(shift) === offset : wordMapOffset(shift, index)) return pointer;
  }
  return undefined;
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
  const src = address(load.args[0], pointers, form.i, offset);
  const dst = address(store.args[0], pointers, form.i, offset);
  return src && dst ? { ...chain, src, dst, blocks: form.blocks } : undefined;
}

type BiasMap = NonNullable<ReturnType<typeof biasMap>>;
type Plan = NonNullable<ReturnType<typeof saturatedBias>>;

function body(first: BiasMap, plan: Plan, prefix: string, helper: string, width: number,
  meter?: WordBiasMeter): string {
  const { bits, signed, type } = first;
  const predicate = meter?.predicate;
  const ordered = predicate && !("constant" in predicate) ? predicate : undefined;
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
    const loads: string[] = [], operations: string[] = [];
    for (let i = 0; i < count; i++) {
      const offset = 16 * i;
      const lo = `lo${i}`, hi = `hi${i}`;
      if (!("constant" in plan)) loads.push(
        `const ${lo} = ${prefix}.low(src + ${offset}); const ${hi} = ${prefix}.high(src + ${offset});`);
      let outLo = program(lo), outHi = program(hi);
      if (ordered && !ordered.source) {
        operations.push(`const outLo${i} = ${outLo}; const outHi${i} = ${outHi};`);
        outLo = `outLo${i}`;
        outHi = `outHi${i}`;
      }
      operations.push(`${prefix}.write(dst + ${offset}, ${outLo}, ${outHi});`);
      if (ordered) {
        const [a, b] = ordered.source ? [lo, hi] : [outLo, outHi];
        operations.push(`bins += ${prefix}.meterPair<${ordered.type}, ${ordered.equal ? "bool" : "i32"}, i32>(` +
          `${a}, ${b}, ${spread(ordered.bound)});`);
      }
    }
    return [...loads, ...operations].join("\n");
  };
  const loops = (remaining: string) => `
    ${width > 1 ? `while (${remaining} >= ${width}) {
      ${emit(width)}
      dst += ${16 * width}; src += ${16 * width}; ${remaining} -= ${width};
    }` : ""}
    while (${remaining} != 0) {
      ${emit(1)}
      dst += 16; src += 16; --${remaining};
    }`;
  const count = ordered ? `
    let total: u32 = 0;
    ${ordered.invert ? `const lanes = blocks * ${128 / bits};` : ""}
    while (blocks != 0) {
      let pending = blocks < 64 ? blocks : 64;
      blocks -= pending;
      let bins: u64 = 0;
      ${loops("pending")}
      total += ${prefix}.sumMeter<${ordered.type}, bool>(bins);
    }
    return i64(${ordered.invert ? "lanes - total" : "total"});
  ` : `
    ${predicate && "constant" in predicate && predicate.constant ? `const hits = blocks * ${128 / bits};` : ""}
    ${loops("blocks")}
    return ${meter ? predicate && "constant" in predicate && predicate.constant ? "i64(hits)" : "0" : "true"};
  `;
  return `@noinline function ${helper}(dst: usize, src: usize, blocks: u32): ${meter ? "i64" : "bool"} {
    const bytes = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    const inputEnd = u64(src) + bytes;
    if (inputEnd > limit || u64(dst) + bytes > limit ||
        (dst > src && u64(dst) < inputEnd)) return ${meter ? "-1" : "false"};
    ${count}
  }`;
}

export function fuseWordBiasMaps(fn: FunctionDeclaration, prefix: string, definitions: string[],
  parse: (text: string) => Statement, method: (call: CallExpression) => string | undefined, width: number,
  meters?: WordBiasMeterMode): void {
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
    const meter = meters && biasMeter(statements[end], statements[end + 1], first, offsets, method,
      (expr, index) => address(expr, pointers, index), meters);
    if (!meter && end === start + 1) continue;
    const plan = saturatedBias(first.bits, first.signed, offsets, meter ? 3 : undefined);
    if (!plan) continue;
    const helper = `${prefix}BiasMap${definitions.length}`;
    definitions.push(body(first, plan, prefix, helper, width, meter || undefined));
    if (meter) {
      const result = helper + "Hits";
      const block = parse(`{
        const ${result} = ${helper}(${first.dst}, ${first.src}, ${first.blocks});
        if (${result} >= 0) { ${meter.total} += u32(${result}); } else {}
      }`) as BlockStatement;
      const branch = block.statements[1] as IfStatement;
      branch.ifFalse = Node.createBlockStatement(
        [...statements.slice(start, end), statements[end + 1]], statements[start].range);
      statements.splice(start, end + 2 - start, statements[end], block);
      continue;
    }
    const branch = parse(`if (!${helper}(${first.dst}, ${first.src}, ${first.blocks})) {}`) as IfStatement;
    // Keep the original pass ordering if overlap or a trap exposes an
    // intermediate version of the destination.
    branch.ifTrue = Node.createBlockStatement(statements.slice(start, end), statements[start].range);
    statements.splice(start, end - start, branch);
  }
}
