import {
  ASTBuilder, AssertionExpression, BinaryExpression, BlockStatement, CallExpression, CommonFlags,
  DeclarationStatement, DecoratorKind, Expression, ExpressionStatement, FunctionDeclaration,
  IdentifierExpression, IfStatement, ImportStatement, IntegerLiteralExpression, ParameterNode,
  ParenthesizedExpression, Parser, ReturnStatement, Source, SourceKind, Token, Tokenizer,
  TypeParameterNode, VariableDeclaration, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

const prefix = "__asSimdDecodePair";
const builtins = new Set(["bool", "u8", "u32", "u64", "usize", "f32", "load", "store", "memory", "size", "data"]);
const identifier = /^[A-Za-z_$][\w$]*$/;
const reserved = (name: string) => builtins.has(name) || name.startsWith(prefix);
const safe = (name: string) => identifier.test(name) && !reserved(name);

function unwrap(expr: Expression | null | undefined) {
  while (expr instanceof ParenthesizedExpression) expr = expr.expression;
  return expr;
}
function id(expr: Expression | null | undefined): string | undefined {
  const inner = unwrap(expr);
  return inner instanceof IdentifierExpression ? inner.text : undefined;
}
function integer(expr: Expression | null | undefined): bigint | undefined {
  const inner = unwrap(expr);
  return inner instanceof IntegerLiteralExpression ? BigInt(i64_to_string(inner.value, true)) : undefined;
}
function binary(expr: Expression | null | undefined, op: Token): BinaryExpression | undefined {
  const inner = unwrap(expr);
  return inner instanceof BinaryExpression && inner.operator === op ? inner : undefined;
}
function call(expr: Expression | null | undefined, arity: number, generic?: string): CallExpression | undefined {
  const inner = unwrap(expr);
  if (!(inner instanceof CallExpression) || !id(inner.expression) || inner.args.length !== arity) return;
  if (generic ? inner.typeArguments?.length !== 1 || !simpleType(inner.typeArguments[0], generic) :
      inner.typeArguments?.length) return;
  return inner;
}
function cast(expr: Expression, type: string): Expression | undefined {
  const inner = unwrap(expr);
  if (inner instanceof AssertionExpression && simpleType(inner.toType ?? undefined, type)) return inner.expression;
  const convert = call(inner, 1);
  return convert && id(convert.expression) === type ? convert.args[0] : undefined;
}
function binding(stmt: unknown) {
  if (!(stmt instanceof VariableStatement) || stmt.declarations.length !== 1) return;
  const decl = stmt.declarations[0];
  if (decl.flags === CommonFlags.Const && !decl.decorators?.length && decl.initializer) return decl;
  return;
}
function output(stmt: unknown) {
  return stmt instanceof ReturnStatement ? stmt.value : null;
}

function declarations(source: Source): DeclarationStatement[] {
  return source.statements.flatMap(stmt => {
    if (stmt instanceof VariableStatement) return stmt.declarations;
    if (stmt instanceof DeclarationStatement) return [stmt];
    return stmt instanceof ImportStatement ? stmt.declarations ?? [] : [];
  });
}

type Body = FunctionDeclaration & { body: BlockStatement };
type Scope = Map<string, DeclarationStatement>;
type Located = { fn: Body; source: Source };

function signature(fn: FunctionDeclaration, types: string[], result: string): fn is Body {
  return fn.body instanceof BlockStatement && !(fn.flags & ~CommonFlags.Export) && !fn.typeParameters?.length &&
    simpleType(fn.signature.returnType ?? undefined, result) &&
    !fn.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline || d.args?.length) &&
    fn.signature.parameters.length === types.length &&
    fn.signature.parameters.every((parameter, i) => !parameter.initializer && safe(parameter.name.text) &&
      simpleType(parameter.type, types[i])) &&
    new Set(fn.signature.parameters.map(parameter => parameter.name.text)).size === types.length;
}

class Proof {
  readonly scopes = new Map<Source, Scope>();
  private readonly sources = new Map<string, Source>();

  constructor(sources: Source[]) {
    for (const source of sources) {
      const bindings = declarations(source);
      const scope = new Map(bindings.map(decl => [decl.name.text, decl]));
      if (scope.size !== bindings.length || bindings.some(decl => reserved(decl.name.text)) ||
          source.statements.some(stmt => stmt instanceof ImportStatement &&
            stmt.namespaceName && reserved(stmt.namespaceName.text))) continue;
      this.scopes.set(source, scope);
      this.sources.set(source.internalPath, source);
    }
  }

  resolve(source: Source, name: string | undefined, types: string[], result: string): Located | undefined {
    if (!name || !safe(name)) return;
    const decl = this.scopes.get(source)?.get(name);
    if (decl instanceof FunctionDeclaration && signature(decl, types, result)) return { fn: decl, source };
    for (const stmt of source.statements) {
      if (!(stmt instanceof ImportStatement)) continue;
      const alias = stmt.declarations?.find(binding => binding === decl);
      if (!alias) continue;
      const owner = this.sources.get(stmt.internalPath);
      const fn = owner && this.scopes.get(owner)?.get(alias.foreignName.text);
      if (owner && fn instanceof FunctionDeclaration && fn.flags & CommonFlags.Export &&
          signature(fn, types, result)) return { fn, source: owner };
    }
    return;
  }
}

function shiftedName(expr: Expression | null | undefined, name: string, amount: bigint, op: Token) {
  const shift = binary(expr, op);
  return shift && id(shift.left) === name && integer(shift.right) === amount;
}
function rightShift(expr: Expression | null | undefined) {
  return binary(expr, Token.GreaterThan_GreaterThan) ?? binary(expr, Token.GreaterThan_GreaterThan_GreaterThan);
}
function orTerms(expr: Expression): Expression[] {
  const op = binary(expr, Token.Bar);
  return op ? [...orTerms(op.left), ...orTerms(op.right)] : [expr];
}

/** Read the bytes of a finite, pure unsigned nibble-to-word mapping. */
function nibbleBits(fn: Body): ((code: number) => bigint) | undefined {
  const parts = fn.body.statements;
  if (parts.length !== 4) return;
  const [shift, lo, hi] = parts.slice(0, 3).map(binding);
  const result = output(parts[3]);
  if (!shift || !lo || !hi || !result ||
      [shift, lo, hi].some(decl => !safe(decl!.name.text) || decl!.type && !simpleType(decl!.type, "u32"))) return;
  const code = fn.signature.parameters[0].name.text;
  if (new Set([code, shift.name.text, lo.name.text, hi.name.text]).size !== 4) return;
  const address = binary(shift.initializer, Token.LessThan_LessThan);
  const mask = address && binary(address.left, Token.Ampersand);
  const limit = mask && integer(mask.right);
  if (!address || !mask || id(mask.left) !== code || limit === undefined || limit > 7n ||
      integer(address.right) !== 3n) return;

  function literalBytes(expr: Expression): bigint | undefined {
    const truncated = binary(expr, Token.Ampersand);
    const before = truncated && integer(truncated.right) === 255n && cast(truncated.left, "u32");
    const at = before && rightShift(before);
    const value = at && id(at.right) === shift!.name.text ? integer(at.left) : undefined;
    // A 32-bit literal would use a different shift modulus.
    return value !== undefined && value > 0xffffffffn ? value : undefined;
  }
  const terms = orTerms(result);
  const low = literalBytes(lo.initializer!);
  const high = literalBytes(hi.initializer!);
  if (low === undefined || high === undefined ||
      !terms.some(expr => shiftedName(expr, lo.name.text, 16n, Token.LessThan_LessThan)) ||
      !terms.some(expr => shiftedName(expr, hi.name.text, 24n, Token.LessThan_LessThan))) return;
  const signed = terms.find(expr => {
    const shift = binary(expr, Token.LessThan_LessThan);
    const bits = shift && binary(shift.left, Token.Ampersand);
    return bits && id(bits.left) === code && integer(bits.right) === 8n && integer(shift!.right) === 28n;
  });
  if (terms.length !== (signed ? 3 : 2)) return;
  return nibble => {
    const value = BigInt(nibble);
    const shift = (value & limit) * 8n;
    return ((low >> shift & 255n) << 16n) | ((high >> shift & 255n) << 24n) |
      (signed ? (value & 8n) << 28n : 0n);
  };
}

function packedPair(expr: Expression, lo: string, hi: string): boolean {
  const combined = binary(expr, Token.Bar);
  const upper = combined && binary(combined.right, Token.LessThan_LessThan);
  return !!combined && !!upper && integer(upper.right) === 32n &&
    id(cast(combined.left, "u64")) === lo && id(cast(upper.left, "u64")) === hi;
}

function storeExpr(stmt: unknown): CallExpression | undefined {
  const body = stmt instanceof BlockStatement && stmt.statements.length === 1 ? stmt.statements[0] : stmt;
  if (!(body instanceof ExpressionStatement)) return;
  const value = call(body.expression, 2, "u64");
  return value && id(value.expression) === "store" ? value : undefined;
}

function pairStore(fn: Body): boolean {
  const [dst, lo, hi, scaled] = fn.signature.parameters.map(p => p.name.text);
  const branch = fn.body.statements.length === 1 && fn.body.statements[0];
  if (!(branch instanceof IfStatement) || id(branch.condition) !== scaled) return false;
  const store = storeExpr(branch.ifFalse);
  return !!store && id(store.args[0]) === dst && packedPair(store.args[1], lo, hi);
}

function advanced(stmt: unknown, variable: string, amount: bigint, op: Token): boolean {
  if (!(stmt instanceof ExpressionStatement)) return false;
  const assign = binary(stmt.expression, op);
  return !!assign && id(assign.left) === variable && integer(assign.right) === amount;
}

type Plan = { dst: string; src: string; count: string; scaled?: string; decoder: string; bits: (code: number) => bigint };

function matchLoop(proof: Proof, source: Source, loop: WhileStatement, params: Map<string, ParameterNode>,
  locals: Set<string>): Plan | undefined {
  const body = loop.body;
  const condition = binary(loop.condition, Token.GreaterThan_Equals);
  const count = condition && id(condition.left);
  if (!(body instanceof BlockStatement) || body.statements.length !== 5 || !count ||
      integer(condition?.right) !== 2n || !simpleType(params.get(count)?.type, "usize")) return;
  const [read, write, next, stride, consume] = body.statements;
  const word = binding(read);
  const load = word && (!word.type || simpleType(word.type, "u8")) && call(word.initializer, 1, "u8");
  const src = load && id(load.args[0]);
  if (!word || !src || id(load.expression) !== "load" || !simpleType(params.get(src)?.type, "usize") ||
      !(write instanceof ExpressionStatement) || !advanced(consume, count, 2n, Token.Minus_Equals)) return;
  const bump = next instanceof ExpressionStatement ? ASTBuilder.build(next).replace(/\s+|;$/g, "") : undefined;
  if (bump !== `++${src}` && bump !== `${src}++` && !advanced(next, src, 1n, Token.Plus_Equals)) return;

  let low: CallExpression | undefined;
  let high: CallExpression | undefined;
  let scaled: string | undefined;
  let dst: string | undefined;
  const store = storeExpr(write);
  if (store) {
    const pair = binary(store.args[1], Token.Bar);
    const upper = pair && binary(pair.right, Token.LessThan_LessThan);
    const lowerValue = pair && cast(pair.left, "u64");
    const upperValue = upper && integer(upper.right) === 32n && cast(upper.left, "u64");
    low = lowerValue ? call(lowerValue, 1) : undefined;
    high = upperValue ? call(upperValue, 1) : undefined;
    dst = id(store.args[0]);
  } else {
    const dispatch = call(write.expression, 5);
    const callee = dispatch && id(dispatch.expression);
    if (!dispatch || !callee || locals.has(callee)) return;
    const storeHelper = proof.resolve(source, callee, ["usize", "u32", "u32", "bool", "f32"], "void");
    if (!storeHelper || !pairStore(storeHelper.fn)) return;
    scaled = id(dispatch.args[3]);
    const factor = id(dispatch.args[4]);
    if (!scaled || !simpleType(params.get(scaled)?.type, "bool") ||
        !factor || !simpleType(params.get(factor)?.type, "f32")) return;
    low = call(dispatch.args[1], 1);
    high = call(dispatch.args[2], 1);
    dst = id(dispatch.args[0]);
  }
  const target = low && id(low.expression);
  const other = high && rightShift(high.args[0]);
  if (!dst || !simpleType(params.get(dst)?.type, "usize") || new Set([dst, src, count]).size !== 3 ||
      !advanced(stride, dst, 8n, Token.Plus_Equals) || !target || locals.has(target) ||
      !low || !high || id(high.expression) !== target || id(low.args[0]) !== word.name.text ||
      !other || id(other.left) !== word.name.text || integer(other.right) !== 4n) return;
  const decoder = proof.resolve(source, target, ["u32"], "u32");
  const bits = decoder && nibbleBits(decoder.fn);
  if (bits) return { dst, src, count, scaled, decoder: target, bits };
  return;
}

function schedule(plan: Plan, table: string, valid: string, original: WhileStatement): string {
  const { dst, src, count, scaled } = plan;
  const address = prefix + "Address", end = prefix + "End";
  return `{
    if (${scaled ? `!${scaled} && ` : ""}${count} >= 256) {
      const ${address} = ${table}();
      const ${end} = u64(${dst}) + ((u64(${count}) & ~u64(1)) << 2);
      if (${end} <= (u64(memory.size()) << 16) &&
          (${end} <= u64(${address}) || u64(${address}) + 2048 <= u64(${dst})) &&
          ${valid}(${address})) {
        do {
          store<u64>(${dst}, load<u64>(${address} + (usize(load<u8>(${src})) << 3)));
          ${src} += 1;
          ${dst} += 8;
          ${count} -= 2;
        } while (${count} >= 2);
      }
    }
    ${ASTBuilder.build(original)}
  }`;
}

function tables({ bits, decoder }: Plan, table: string, valid: string): string {
  const values = Array.from({ length: 256 }, (_, i) =>
    "0x" + (bits(i & 15) | (bits(i >>> 4) << 32n)).toString(16));
  const address = prefix + "VerifyAddress", row = prefix + "Row", upper = prefix + "Upper";
  const masks = Array.from({ length: 4 }, (_, i) => prefix + "Mask" + i);
  // Each row shares the high word. Unroll only across the fixed low words.
  const checks = Array.from({ length: 16 }, (_, i) =>
    `${masks[i & 3]} |= load<u64>(${address}, ${8 * i}) ^ (${upper} | 0x${bits(i).toString(16)});`);
  return `function ${table}(): usize { return memory.data<u64>([${values.join(",")}]); }
function ${valid}(${address}: usize): bool {
  let ${masks.map(mask => mask + ": u64 = 0").join(", ")};
  for (let ${row}: u32 = 0; ${row} < 16; ++${row}) {
    const ${upper} = u64(${decoder}(${row})) << 32;
    ${checks.join("\n")}
    ${address} += 128;
  }
  return (${masks.join(" | ")}) == 0;
}`;
}

export function specializeNibbleDecodePairs(parser: Parser): number {
  if (parser.sources.some(source => declarations(source).some(decl => reserved(decl.name.text) &&
      decl.decorators?.some(d => d.decoratorKind === DecoratorKind.Global)))) return 0;
  const proof = new Proof(parser.sources);
  let changes = 0;
  for (const source of proof.scopes.keys()) {
    const helpers: FunctionDeclaration[] = [];
    const mappings = new Map<string, [string, string]>();
    for (const stmt of source.statements) {
      if (!(stmt instanceof FunctionDeclaration) || !(stmt.body instanceof BlockStatement)) continue;
      const params = new Map(stmt.signature.parameters.map(param => [param.name.text, param]));
      const locals = new Set(params.keys());
      let invalid = false;
      walk(stmt.body, node => {
        if (node instanceof VariableStatement) for (const decl of node.declarations) {
          if (locals.has(decl.name.text) || !safe(decl.name.text)) invalid = true;
          locals.add(decl.name.text);
        }
        if (node instanceof DeclarationStatement && !(node instanceof VariableDeclaration) ||
            node instanceof ParameterNode || node instanceof TypeParameterNode) invalid = true;
      });
      if (invalid || stmt.typeParameters?.length || [...locals].some(name => reserved(name))) continue;
      for (const [i, loop] of stmt.body.statements.entries()) {
        if (!(loop instanceof WhileStatement)) continue;
        const plan = matchLoop(proof, source, loop, params, locals);
        if (!plan) continue;
        const key = Array.from({ length: 16 }, (_, nibble) => plan.bits(nibble)).join(",");
        const existing = mappings.get(key);
        const names: [string, string] = existing ?? [prefix + "Table" + mappings.size, prefix + "Valid" + mappings.size];
        const [table, valid] = names;
        const text = (existing ? "" : tables(plan, table, valid)) +
          `function ${prefix}Dispatch(): void ${schedule(plan, table, valid, loop)}`;
        const current = parser.currentSource;
        parser.currentSource = source;
        try {
          const tokenizer = new Tokenizer(new Source(SourceKind.User, source.normalizedPath, text));
          const parsed: FunctionDeclaration[] = [];
          for (let j = 0; j < (existing ? 1 : 3); ++j) {
            const generated = parser.parseTopLevelStatement(tokenizer);
            if (!(generated instanceof FunctionDeclaration)) break;
            parsed.push(generated);
          }
          if (parsed.length !== (existing ? 1 : 3)) continue;
          const body = parsed.pop()?.body;
          if (!(body instanceof BlockStatement)) continue;
          stmt.body.statements[i] = body;
          mappings.set(key, names);
          helpers.push(...parsed);
          changes++;
        } finally {
          parser.currentSource = current;
        }
      }
    }
    source.statements.push(...helpers);
  }
  return changes;
}
