import {
  AssertionExpression, BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement,
  DecoratorKind, Expression, ExpressionStatement, FunctionDeclaration, IdentifierExpression, ImportStatement,
  IntegerLiteralExpression, ParameterNode, ParenthesizedExpression, Parser, PropertyAccessExpression,
  ReturnStatement, Source, SourceKind, Token, Tokenizer, TypeParameterNode, UnaryPrefixExpression, VariableDeclaration,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

const prefix = "__asSimdNibble";
const intrinsics = new Set(["v128", "i8x16", "i16x8", "u8", "i8", "u16", "u32"]);
const identifier = /^[A-Za-z_$][\w$]*$/;
const reserved = (name: string) => intrinsics.has(name) || name.startsWith(prefix);
const safe = (name: string) => identifier.test(name) && !reserved(name);

function unwrap(expr: Expression | null | undefined) {
  while (expr instanceof ParenthesizedExpression) expr = expr.expression;
  return expr;
}
function name(expr: Expression | null | undefined): string | undefined {
  const inner = unwrap(expr);
  return inner instanceof IdentifierExpression ? inner.text : undefined;
}
function literal(expr: Expression | null | undefined): number | undefined {
  const inner = unwrap(expr);
  if (!(inner instanceof IntegerLiteralExpression)) return;
  const value = Number(i64_to_string(inner.value, true));
  return Number.isSafeInteger(value) ? value : undefined;
}
function callName(expr: Expression): string | undefined {
  return expr instanceof PropertyAccessExpression ? name(expr.expression) + "." + expr.property.text : name(expr);
}
function call(expr: Expression | null | undefined, arity: number, callee?: string): CallExpression | undefined {
  const inner = unwrap(expr);
  return inner instanceof CallExpression && inner.args.length === arity && !inner.typeArguments?.length &&
    (!callee || callName(inner.expression) === callee) ? inner : undefined;
}
function output(stmt: unknown): Expression | null {
  return stmt instanceof ReturnStatement ? stmt.value : null;
}

function declarations(source: Source): DeclarationStatement[] {
  return source.statements.flatMap(stmt => {
    if (stmt instanceof VariableStatement) return stmt.declarations;
    if (stmt instanceof DeclarationStatement) return [stmt];
    return stmt instanceof ImportStatement ? stmt.declarations ?? [] : [];
  });
}

type FunctionBody = FunctionDeclaration & { body: BlockStatement };
type Located = { fn: FunctionBody; source: Source };

function signature(fn: FunctionDeclaration, arity: number, type = "v128"): fn is FunctionBody {
  return fn.body instanceof BlockStatement && !(fn.flags & ~CommonFlags.Export) &&
    simpleType(fn.signature.returnType ?? undefined, "v128") &&
    !fn.typeParameters?.length &&
    !fn.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline || d.args?.length) &&
    fn.signature.parameters.length === arity &&
    fn.signature.parameters.every(param => !param.initializer && safe(param.name.text) &&
      simpleType(param.type, type)) &&
    new Set(fn.signature.parameters.map(param => param.name.text)).size === arity;
}

function binding(stmt: unknown) {
  if (!(stmt instanceof VariableStatement) || stmt.declarations.length !== 1) return;
  const [decl] = stmt.declarations;
  if (decl.flags === CommonFlags.Const && !decl.decorators?.length && decl.initializer &&
      safe(decl.name.text) && (!decl.type || simpleType(decl.type, "v128"))) return decl;
  return;
}

type Lookup = { table: number[]; projected: string };
type Scan = { tail: string; mask: number[]; high: number[]; low: number[]; current: number[] };

/** Recognize byte permutations and pure literal lookup tables. The final
 * checker call stays opaque and keeps its original arguments and position. */
class Proof {
  private readonly sources: Map<string, Source>;
  private readonly scopes: Map<Source, Map<string, DeclarationStatement>>;

  constructor(sources: Source[]) {
    const eligible = sources.map(source => ({ source, bindings: declarations(source) })).filter(({ source, bindings }) =>
      !bindings.some(binding => reserved(binding.name.text)) &&
      !source.statements.some(stmt => stmt instanceof ImportStatement && stmt.namespaceName &&
        reserved(stmt.namespaceName.text)));
    this.sources = new Map(eligible.map(({ source }) => [source.internalPath, source]));
    this.scopes = new Map(eligible.map(({ source, bindings }) =>
      [source, new Map(bindings.map(binding => [binding.name.text, binding]))]));
  }

  eligible(source: Source): boolean {
    return this.scopes.has(source);
  }

  resolve(source: Source, target: string | undefined, arity: number, type = "v128"): Located | undefined {
    if (!target || !safe(target)) return;
    const local = this.scopes.get(source)?.get(target);
    if (local instanceof FunctionDeclaration && signature(local, arity, type)) return { fn: local, source };
    for (const stmt of source.statements) {
      if (!(stmt instanceof ImportStatement)) continue;
      const imported = stmt.declarations?.find(binding => binding === local);
      if (!imported) continue;
      const owner = this.sources.get(stmt.internalPath);
      if (!owner) return;
      const fn = this.scopes.get(owner)?.get(imported.foreignName.text);
      if (fn instanceof FunctionDeclaration && fn.flags & CommonFlags.Export && signature(fn, arity, type))
        return { fn, source: owner };
    }
    return;
  }

  private byte(source: Source, expr: Expression, depth = 0, locals?: ReadonlySet<string>): number | undefined {
    if (depth > 12) return;
    const n = literal(expr);
    if (n !== undefined) return n >= 0 && n <= 255 ? n : undefined;
    expr = unwrap(expr) as Expression;
    if (expr instanceof IdentifierExpression) {
      if (locals?.has(expr.text)) return;
      const decl = this.scopes.get(source)?.get(expr.text);
      if (!(decl instanceof VariableDeclaration) || decl.flags !== CommonFlags.Const || decl.decorators?.length ||
          !decl.initializer || (decl.type && !simpleType(decl.type, "u8"))) return;
      return this.byte(source, decl.initializer, depth + 1);
    }
    if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus) {
      const magnitude = literal(expr.operand);
      if (magnitude !== undefined && magnitude <= 128) return (-magnitude) & 255;
    }
    if (expr instanceof BinaryExpression) {
      const a = this.byte(source, expr.left, depth + 1, locals);
      const b = this.byte(source, expr.right, depth + 1, locals);
      if (a === undefined || b === undefined) return;
      if (expr.operator === Token.Bar) return a | b;
      if (expr.operator === Token.Ampersand) return a & b;
      if (expr.operator === Token.Caret) return a ^ b;
      if (expr.operator === Token.LessThan_LessThan && literal(expr.right) === b && b < 8 && (a << b) <= 255) return a << b;
    }
    return;
  }

  private table(source: Source, expr: Expression, depth = 0, locals?: ReadonlySet<string>): number[] | undefined {
    if (depth > 8) return;
    const inner = unwrap(expr);
    if (!(inner instanceof CallExpression)) return;
    const target = callName(inner.expression);
    if (target && locals?.has(target)) return;
    const splat = target === "v128.splat" && inner.typeArguments?.length === 1 &&
      simpleType(inner.typeArguments[0], "u8") || target === "i8x16.splat" && !inner.typeArguments?.length;
    if (splat && inner.args.length === 1) {
      const value = this.byte(source, inner.args[0], 0, locals);
      if (value !== undefined) return Array(16).fill(value);
    }
    if (inner.typeArguments?.length) return;
    if (inner.args.length === 0) {
      const table = this.resolve(source, target, 0);
      const value = table && table.fn.body.statements.length === 1 && output(table.fn.body.statements[0]);
      if (value) return this.table(table.source, value, depth + 1);
    }
    if (inner.args.length !== 16) return;
    if (target !== "v128" && target !== "i8x16") {
      const constructor = this.resolve(source, target, 16, "u32");
      const value = constructor && constructor.fn.body.statements.length === 1 && output(constructor.fn.body.statements[0]);
      const make = value && call(value, 16, "v128");
      if (!make || !constructor || make.args.some((arg, i) => {
        const cast = unwrap(arg);
        return !(cast instanceof AssertionExpression) || !simpleType(cast.toType ?? undefined, "i8") ||
          name(cast.expression) !== constructor.fn.signature.parameters[i].name.text;
      })) return;
    }
    const bytes = inner.args.map(arg => this.byte(source, arg, 0, locals));
    if (bytes.every(byte => byte !== undefined)) return bytes;
    return;
  }

  private low(source: Source, expr: Expression, locals: ReadonlySet<string>): string | undefined {
    const and = call(expr, 2, "v128.and");
    if (!and) return;
    for (const [a, b] of [and.args, [...and.args].reverse()]) {
      if (this.table(source, b, 0, locals)?.every(byte => byte === 15)) return name(a);
    }
    return;
  }

  private high(source: Source, expr: Expression, locals: ReadonlySet<string>): string | undefined {
    const target = call(expr, 1);
    const callee = target && name(target.expression);
    if (!callee || locals.has(callee)) return;
    const helper = this.resolve(source, callee, 1);
    const value = helper && helper.fn.body.statements.length === 1 && output(helper.fn.body.statements[0]);
    const and = value && call(value, 2, "v128.and");
    if (!helper || !and) return;
    const shift = and.args[0];
    if (!(shift instanceof CallExpression) || shift.args.length !== 2 || literal(shift.args[1]) !== 4 ||
        name(shift.args[0]) !== helper.fn.signature.parameters[0].name.text) return;
    const op = callName(shift.expression);
    const byteShift = (op === "i8x16.shr_u" || op === "i16x8.shr_u") && !shift.typeArguments?.length ||
      op === "v128.shr" && shift.typeArguments?.length === 1 && simpleType(shift.typeArguments[0], "u16");
    if (byteShift && this.table(helper.source, and.args[1], 0, new Set([helper.fn.signature.parameters[0].name.text]))?.every(byte => byte === 15)) return name(target.args[0]);
    return;
  }

  private lookup(source: Source, decl: VariableDeclaration, high: boolean, locals: ReadonlySet<string>): Lookup | undefined {
    const lookup = call(decl.initializer, 2, "i8x16.swizzle");
    if (!lookup) return;
    const table = this.table(source, lookup.args[0], 0, locals);
    const projected = high ? this.high(source, lookup.args[1], locals) : this.low(source, lookup.args[1], locals);
    if (table && projected) return { table, projected };
    return;
  }

  private cases(source: Source, callee: string | undefined): Omit<Scan, "tail" | "mask"> | undefined {
    const proof = this.resolve(source, callee, 2);
    if (!proof || proof.fn.body.statements.length !== 4) return;
    const [current, previous] = proof.fn.signature.parameters.map(arg => arg.name.text);
    const [a, b, c, ret] = proof.fn.body.statements;
    const first = binding(a), second = binding(b), third = binding(c);
    if (!first || !second || !third) return;
    const locals = new Set([current, previous, first.name.text, second.name.text, third.name.text]);
    if (locals.size !== 5) return;
    const both = call(output(ret), 2, "v128.and");
    const leading = both && call(both.args[0], 2, "v128.and");
    if (!both || !leading || name(leading.args[0]) !== first.name.text ||
        name(leading.args[1]) !== second.name.text || name(both.args[1]) !== third.name.text) return;
    const hi = this.lookup(proof.source, first, true, locals), lo = this.lookup(proof.source, second, false, locals);
    const curr = this.lookup(proof.source, third, true, locals);
    if (hi?.projected === previous && lo?.projected === previous && curr?.projected === current)
      return { high: hi.table, low: lo.table, current: curr.table };
    return;
  }

  checker(source: Source, fn: FunctionDeclaration): Scan | undefined {
    if (!signature(fn, 3) || fn.body.statements.length !== 3) return;
    const [input, previous, acc] = fn.signature.parameters.map(arg => arg.name.text);
    const [a, b, ret] = fn.body.statements;
    const shifted = binding(a), lookups = binding(b);
    if (!shifted || !lookups ||
        new Set([input, previous, acc, shifted.name.text, lookups.name.text]).size !== 5) return;
    const window = call(shifted.initializer, 2);
    const lookup = call(lookups.initializer, 2);
    const merge = call(output(ret), 2, "v128.or");
    const next = merge && name(merge.args[0]) === acc && call(merge.args[1], 3);
    if (!window || name(window.args[0]) !== input || name(window.args[1]) !== previous ||
        !lookup || name(lookup.args[0]) !== input || name(lookup.args[1]) !== shifted.name.text ||
        !next || name(next.args[0]) !== input || name(next.args[1]) !== previous ||
        name(next.args[2]) !== lookups.name.text) return;
    const functions = [window, lookup, next].map(call => name(call.expression));
    if (functions.some(value => !value || [input, previous, acc, shifted.name.text, lookups.name.text].includes(value))) return;
    const tail = functions[2]!;
    if (!this.resolve(source, tail, 3)) return;
    const windowHelper = this.resolve(source, functions[0], 2);
    const shuffle = windowHelper && windowHelper.fn.body.statements.length === 1 &&
      call(output(windowHelper.fn.body.statements[0]), 18, "i8x16.shuffle");
    if (!windowHelper || !shuffle) return;
    const [now, before] = windowHelper.fn.signature.parameters.map(arg => arg.name.text);
    const ordered = name(shuffle.args[0]) === before && name(shuffle.args[1]) === now;
    if (!ordered && (name(shuffle.args[0]) !== now || name(shuffle.args[1]) !== before)) return;
    const mask: number[] = [];
    for (const arg of shuffle.args.slice(2)) {
      const byte = literal(arg);
      if (byte === undefined || byte < 0 || byte > 31) return;
      mask.push(ordered ? byte : byte ^ 16);
    }
    const tables = this.cases(source, functions[1]);
    if (tables) return { ...tables, tail, mask };
    return;
  }
}

type Update = { callee: string; input: string; previous: string; acc: string };

function update(stmt: unknown): Update | undefined {
  const assign = stmt instanceof ExpressionStatement && unwrap(stmt.expression);
  if (!(assign instanceof BinaryExpression) || assign.operator !== Token.Equals) return;
  const target = call(assign.right, 3);
  const callee = target && name(target.expression);
  const acc = name(assign.left);
  const input = target && name(target.args[0]), previous = target && name(target.args[1]);
  if (callee && input && previous && acc && name(target?.args[2]) === acc &&
      input !== acc && previous !== acc && [callee, input, previous, acc].every(safe))
    return { callee, input, previous, acc };
  return;
}

function profitable(chunkCount: number, inputCount: number, moveLookup: boolean): boolean {
  // Count SIMD operations before inlining and backend CSE. A hoisted high
  // nibble costs a shift and a mask. Hoisting both leading lookups costs
  // four more operations per unique input. Include the extra shuffle in
  // the high-nibble-only schedule.
  return moveLookup ? 6 * inputCount < 8 * chunkCount : 2 * inputCount < 3 * chunkCount;
}

const vector = (bytes: number[]) => `i8x16(${bytes.map(byte => byte << 24 >> 24).join(",")})`;

function expanded(plan: Scan, steps: Update[], inputs: string[], moveLookup: boolean): string {
  const high = (input: string) => prefix + "High" + inputs.indexOf(input);
  const lead = (input: string) => prefix + "Lead" + inputs.indexOf(input);
  const low = (input: string) => `v128.and(${input}, i8x16.splat(15))`;
  const index = (table: number[], expr: string) => `i8x16.swizzle(${vector(table)}, ${expr})`;
  const shuffle = (previous: string, current: string) => `i8x16.shuffle(${previous}, ${current}, ${plan.mask.join(",")})`;
  return `function ${prefix}Dispatch(): void { {
    ${inputs.map(input => `const ${high(input)} = ${low(`i16x8.shr_u(${input}, 4)`)};`).join("\n")}
    ${moveLookup ? inputs.map(input =>
      `const ${lead(input)} = v128.and(${index(plan.high, high(input))}, ${index(plan.low, low(input))});`).join("\n") : ""}
    ${steps.map(({ input, previous, acc }) => {
      const leading = moveLookup ? shuffle(lead(previous), lead(input)) :
        `v128.and(${index(plan.high, shuffle(high(previous), high(input)))}, ${index(plan.low, low(shuffle(previous, input)))})`;
      const flags = `v128.and(${leading}, ${index(plan.current, high(input))})`;
      return `${acc} = v128.or(${acc}, ${plan.tail}(${input}, ${previous}, ${flags}));`;
    }).join("\n")}
  } }`;
}

export function shareNibbleWindows(parser: Parser, moveLookup: boolean): number {
  if (parser.sources.some(source => declarations(source).some(binding => reserved(binding.name.text) &&
    binding.decorators?.some(d => d.decoratorKind === DecoratorKind.Global)))) return 0;
  const proof = new Proof(parser.sources);
  let changed = 0;
  for (const owner of parser.sources) {
    if (!proof.eligible(owner)) continue;
    const plans = new Map<string, Scan>();
    for (const stmt of owner.statements) {
      if (!(stmt instanceof FunctionDeclaration)) continue;
      const plan = proof.checker(owner, stmt);
      if (plan) plans.set(stmt.name.text, plan);
    }
    if (!plans.size) continue;

    for (const stmt of owner.statements) {
      if (!(stmt instanceof FunctionDeclaration) || !stmt.body || stmt.typeParameters?.length) continue;
      const params = new Set(stmt.signature.parameters.filter(arg => simpleType(arg.type, "v128")).map(arg => arg.name.text));
      const shadowed = new Set(stmt.signature.parameters.map(arg => arg.name.text));
      const locals = new Set<string>();
      const blocks: BlockStatement[] = [];
      let nestedFunction = false;
      walk(stmt.body, node => {
        if (node instanceof DeclarationStatement || node instanceof ParameterNode || node instanceof TypeParameterNode)
          locals.add(node.name.text);
        if (node instanceof FunctionDeclaration) nestedFunction = true;
        if (node instanceof BlockStatement) blocks.push(node);
      });
      for (const local of locals) shadowed.add(local);
      if (nestedFunction || [...shadowed].some(reserved)) continue;
      for (const block of blocks) {
        for (let at = 0; at < block.statements.length; ++at) {
          const first = update(block.statements[at]);
          const plan = first && plans.get(first.callee);
          if (!first || !plan || shadowed.has(first.callee) || shadowed.has(plan.tail)) continue;
          const steps = [first];
          for (let end = at + 1; end < block.statements.length; ++end) {
            const next = update(block.statements[end]);
            if (!next || next.callee !== first.callee || next.acc !== first.acc ||
                next.previous !== steps.at(-1)!.input) break;
            steps.push(next);
          }
          // Calls only receive the stable values of the vector parameters.
          // A checker may trap or change global state between updates.
          if (steps.length < 2 || ![first.acc, first.previous, ...steps.map(step => step.input)]
              .every(arg => params.has(arg) && !locals.has(arg))) continue;
          const inputs = [...new Set([first.previous, ...steps.map(step => step.input)])];
          if (!profitable(steps.length, inputs.length, moveLookup)) continue;
          const old = parser.currentSource;
          parser.currentSource = owner;
          try {
            const source = new Source(SourceKind.User, owner.normalizedPath, expanded(plan, steps, inputs, moveLookup));
            const fn = parser.parseTopLevelStatement(new Tokenizer(source));
            if (fn instanceof FunctionDeclaration && fn.body instanceof BlockStatement) {
              block.statements.splice(at, steps.length, fn.body.statements[0]);
              ++changed;
            }
          } finally {
            parser.currentSource = old;
          }
        }
      }
    }
  }
  return changed;
}
