import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, DecoratorKind, Expression,
  ExpressionStatement, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement,
  IntegerLiteralExpression, ParameterNode, ParenthesizedExpression, Parser, ReturnStatement, Source,
  SourceKind, Statement, Token, Tokenizer, TypeParameterNode, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

const lanes = new Set(["i8x16", "i16x8", "i32x4"]);
const reserved = new Set(["usize", "u64", "v128", "memory", "load", "ctz", ...lanes]);
const word = 0xffffffffffffffffn;

export type PackedIntervalSchedule = "hybrid" | "hybrid-mask" | "stream" | "narrow-run" |
  "page" | "page-once" | "page-pair" | "page-pair-once";

export function isPackedIntervalSchedule(value: string | undefined): value is PackedIntervalSchedule {
  return value === "hybrid" || value === "hybrid-mask" || value === "stream" || value === "narrow-run" ||
    value === "page" || value === "page-once" || value === "page-pair" || value === "page-pair-once";
}

function unwrap(expr: Expression | null): Expression | null {
  while (expr instanceof ParenthesizedExpression) expr = expr.expression;
  return expr;
}

function name(expr: Expression | null): string | undefined {
  const value = unwrap(expr);
  return value instanceof IdentifierExpression ? value.text : undefined;
}

function integer(expr: Expression | null): bigint | undefined {
  const value = unwrap(expr);
  return value instanceof IntegerLiteralExpression ? BigInt(i64_to_string(value.value, true)) : undefined;
}

function binary(expr: Expression | null, operator: Token): BinaryExpression | undefined {
  const value = unwrap(expr);
  return value instanceof BinaryExpression && value.operator === operator ? value : undefined;
}

function call(expr: Expression | null, callee: string): CallExpression | undefined {
  const value = unwrap(expr);
  return value instanceof CallExpression && name(value.expression) === callee && value.args.length === 1 ? value : undefined;
}

function eight(expr: Expression | null): boolean {
  if (integer(expr) === 8n) return true;
  const cast = call(expr, "usize");
  return !!cast && !cast.typeArguments?.length && integer(cast.args[0]) === 8n;
}

function declaration(stmt: Statement | undefined) {
  return stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
}

function update(stmt: Statement, operator: Token, variable: string): boolean {
  if (!(stmt instanceof ExpressionStatement)) return false;
  const compound = binary(stmt.expression, operator);
  if (compound) return name(compound.left) === variable && eight(compound.right);
  const assign = binary(stmt.expression, Token.Equals);
  const arithmetic = assign && binary(assign.right,
    operator === Token.Plus_Equals ? Token.Plus : Token.Minus);
  if (!assign || name(assign.left) !== variable || !arithmetic) return false;
  return name(arithmetic.left) === variable && eight(arithmetic.right) ||
    operator === Token.Plus_Equals && eight(arithmetic.left) && name(arithmetic.right) === variable;
}

function matchInterval(lowWord: bigint, biasWord: bigint, keepWord: bigint) {
  for (const bits of [8, 16, 32]) {
    const laneMask = (1n << BigInt(bits)) - 1n;
    const repeat = word / laneMask;
    const low = lowWord & laneMask, bias = biasWord & laneMask, keep = keepWord & laneMask;
    if (lowWord !== repeat * low || biasWord !== repeat * bias || keepWord !== repeat * keep) continue;
    const free = laneMask ^ keep;
    // The first out-of-range lane either sets a high bit directly or
    // carries into it after adding the bias. Earlier lanes cannot
    // supply a borrow or carry. Reject intervals whose low end wraps.
    if (!keep || !free || (free & (free + 1n)) || bias > free || low + free > laneMask) continue;
    return { bits, low: BigInt.asIntN(bits, low), limit: free - bias };
  }
  return undefined;
}

function scan(loop: WhileStatement, previous: Statement | undefined, pointers: ReadonlySet<string>) {
  const remaining = declaration(previous);
  const range = remaining && binary(remaining.initializer, Token.Minus);
  const ptr = range && name(range.right), end = range && name(range.left);
  if (!remaining || remaining.flags !== CommonFlags.Let || remaining.decorators?.length ||
      (remaining.type && !simpleType(remaining.type, "usize")) ||
      !ptr || !end || ptr === end || !pointers.has(ptr) || !pointers.has(end)) return;
  const rest = remaining.name.text;
  const forward = binary(loop.condition, Token.GreaterThan_Equals);
  const reverse = binary(loop.condition, Token.LessThan_Equals);
  if (!((forward && name(forward.left) === rest && eight(forward.right)) ||
        (reverse && eight(reverse.left) && name(reverse.right) === rest)) ||
      !(loop.body instanceof BlockStatement) || loop.body.statements.length !== 5) return;
  const [wordDecl, stopDecl, hit, fourth, fifth] = loop.body.statements;
  if (!((update(fourth, Token.Plus_Equals, ptr) && update(fifth, Token.Minus_Equals, rest)) ||
        (update(fifth, Token.Plus_Equals, ptr) && update(fourth, Token.Minus_Equals, rest)))) return;
  const difference = declaration(wordDecl), stop = declaration(stopDecl);
  if (!difference || !stop || [difference, stop].some(local =>
    local.flags !== CommonFlags.Const || local.decorators?.length || (local.type && !simpleType(local.type, "u64")))) return;
  const delta = binary(difference.initializer, Token.Minus);
  const read = delta && call(delta.left, "load");
  const low = delta && integer(delta.right);
  if (!read || read.typeArguments?.length !== 1 || !simpleType(read.typeArguments[0], "u64") ||
      name(read.args[0]) !== ptr || low === undefined) return;
  const mask = binary(stop.initializer, Token.Ampersand);
  const union = mask && binary(mask.left, Token.Bar);
  const sum = union && binary(union.right, Token.Plus);
  const value = difference.name.text;
  const keep = mask && integer(mask.right), bias = sum && integer(sum.right);
  if (!union || name(union.left) !== value || !sum || name(sum.left) !== value ||
      keep === undefined || bias === undefined) return;
  const interval = matchInterval(low, bias, keep);
  if (!interval || !(hit instanceof IfStatement) || hit.ifFalse ||
      name(hit.condition) !== stop.name.text || !(hit.ifTrue instanceof ReturnStatement)) return;
  const jump = binary(hit.ifTrue.value, Token.Plus);
  if (!jump || name(jump.left) !== ptr) return;
  const byteShift = Math.log2(interval.bits / 8);
  const scale = byteShift ? binary(jump.right, Token.LessThan_LessThan) : undefined;
  if (byteShift && (!scale || integer(scale.right) !== BigInt(byteShift))) return;
  const lane = binary(scale ? scale.left : jump.right, Token.GreaterThan_GreaterThan);
  const cast = lane && call(lane.left, "usize");
  const zeros = cast && call(cast.args[0], "ctz");
  if (!lane || integer(lane.right) !== BigInt(Math.log2(interval.bits)) ||
      !cast || cast.typeArguments?.length || !zeros || zeros.typeArguments?.length ||
      name(zeros.args[0]) !== stop.name.text) return;
  return { ...interval, ptr, rest, byteShift };
}

function probe(plan: NonNullable<ReturnType<typeof scan>>, schedule: PackedIntervalSchedule): string | undefined {
  const { bits, low, limit, ptr, rest, byteShift } = plan;
  const canNarrow = bits === 16 && BigInt.asUintN(bits, low) + limit < 255n;
  const pair = schedule === "page-pair" || schedule === "page-pair-once";
  if ((pair || schedule === "narrow-run") && !canNarrow) return;

  const invalid = ptr === "invalid" || rest === "invalid" ? "__asSimdInvalid" : "invalid";
  const ascii = ptr === "ascii" || rest === "ascii" ? "__asSimdAscii" : "ascii";
  const maskName = ptr === "mask" || rest === "mask" ? "__asSimdMask" : "mask";
  if ([ptr, rest].some(name => name === invalid || name === ascii || name === maskName)) return;
  const vector = `i${bits}x${128 / bits}`;
  const block = (narrow: boolean, maskFirst = false) => {
    const lane = narrow ? "i8x16" : vector;
    const width = narrow ? 32 : 16;
    const input = narrow ? ascii : `v128.load(${ptr})`;
    const mask = `${lane}.bitmask(${invalid})`;
    const offset = byteShift ? ` << ${byteShift}` : "";
    const exit = maskFirst
      ? `const ${maskName} = ${mask}; if (${maskName}) return ${ptr} + usize(ctz(${maskName})${offset});`
      : `if (v128.any_true(${invalid})) return ${ptr} + usize(ctz(${mask})${offset});`;
    return `
      ${narrow ? `const ${ascii} = i8x16.narrow_i16x8_u(v128.load(${ptr}), v128.load(${ptr}, 16));` : ""}
      const ${invalid} = ${lane}.gt_u(${lane}.sub(${input}, ${lane}.splat(${low})), ${lane}.splat(${limit}));
      ${exit}
      ${ptr} += ${width};
      ${rest} -= ${width};`;
  };
  if (schedule.startsWith("page")) {
    // The packed word proved the page containing the last consumed byte.
    const inPage = (bytes: number) => `${rest} >= ${bytes} && ((${ptr} - 1) & 65535) < ${65536 - bytes}`;
    const once = schedule.endsWith("once");
    return `
      ${pair ? `${once ? "if" : "while"} (${inPage(32)}) { ${block(true)} }` : ""}
      ${pair && once ? "else " : ""}${pair || once ? "if" : "while"} (${inPage(16)}) { ${block(false)} }`;
  }

  const stream = schedule === "stream" || schedule === "narrow-run";
  const narrow = schedule === "narrow-run";
  const width = narrow ? 32 : 16;
  // Check the whole proposed load before changing the order of reads.
  // An overstated span still falls back to the original packed loop.
  return `
    if (${rest} >= 16 && u64(${ptr}) + 16 <= (u64(memory.size()) << 16)) {
      ${block(false, schedule === "hybrid-mask")}
      ${stream ? `if (${rest} >= ${width} && u64(${ptr}) + ${rest} <= (u64(memory.size()) << 16)) {
        while (${rest} >= ${width}) { ${block(narrow)} }
      }` : ""}
    }`;
}

/** Probe the next vector after a successful packed-word interval scan.
 * Check the page or the memory extent before reading ahead. */
export function schedulePackedIntervals(parser: Parser, schedule: PackedIntervalSchedule): number {
  let count = 0;
  if (parser.sources.some(source => source.statements.some(stmt =>
    (stmt instanceof VariableStatement ? stmt.declarations : [stmt]).some(decl =>
      decl instanceof DeclarationStatement && reserved.has(decl.name.text) &&
      decl.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global))))) return count;
  for (const owner of parser.sources) {
    if (!owner.text.includes("ctz") || !owner.text.includes("u64")) continue;
    let shadowed = false;
    for (const stmt of owner.statements) walk(stmt, node => {
      if ((node instanceof DeclarationStatement || node instanceof ParameterNode || node instanceof TypeParameterNode) &&
          reserved.has(node.name.text) ||
          node instanceof ImportStatement && (reserved.has(node.namespaceName?.text ?? "") ||
            node.declarations?.some(decl => reserved.has(decl.name.text)))) shadowed = true;
    });
    if (shadowed) continue;
    for (const fn of owner.statements) {
      if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement)) continue;
      if (!fn.signature.returnType || !simpleType(fn.signature.returnType, "usize")) continue;
      const pointers = new Set(fn.signature.parameters.filter(param => simpleType(param.type, "usize"))
        .map(param => param.name.text));
      for (const [index, loop] of fn.body.statements.entries()) {
        if (!(loop instanceof WhileStatement)) continue;
        const matched = scan(loop, fn.body.statements[index - 1], pointers);
        if (!matched || !(loop.body instanceof BlockStatement)) continue;
        const text = probe(matched, schedule);
        if (!text) continue;
        const source = new Source(SourceKind.User, owner.normalizedPath, `function __asSimdInterval(): void { ${text} }`);
        const previous = parser.currentSource;
        parser.currentSource = owner;
        try {
          const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
          if (fragment instanceof FunctionDeclaration && fragment.body instanceof BlockStatement) {
            loop.body.statements.push(...fragment.body.statements);
            count++;
          }
        } finally {
          parser.currentSource = previous;
        }
      }
    }
  }
  return count;
}
