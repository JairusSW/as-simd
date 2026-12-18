import {
  ASTBuilder, BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, DecoratorKind,
  Expression, ExpressionStatement, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement,
  IntegerLiteralExpression, Node, ParenthesizedExpression, Parser, ReturnStatement, Source, Statement, Token,
  UnaryPrefixExpression, VariableDeclaration, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";

const intrinsics = new Set(["v128", "i8x16", "i32x4", "i8", "u8", "i32", "u32", "u16", "usize", "u64",
  "bool", "void", "memory", "load", "popcnt"]);
const reserved = (name: string) => intrinsics.has(name) ||
  /^__(?:asSimdUtf|fixed|latin)/.test(name) || name === "__lead" || name === "__last";
const plain = (name: string) => /^[A-Za-z_$][\w$]*$/.test(name) && !reserved(name);
const distinct = (names: string[]) => new Set(names).size === names.length && names.every(plain);

// Only use this comparison for the short, explicit operation patterns below.
function normalized(text: string): string {
  const tokens = text.match(/[A-Za-z_$][\w$]*|[0-9]+|\+\+|--|\+=|-=|<<|>>|&&|\|\||<=|>=|==|!=|[^\s]/g) ?? [];
  return tokens.filter((token, i) => token !== ";" ||
    i + 1 < tokens.length && tokens[i + 1] !== "}" && tokens[i + 1] !== ";").join(" ");
}
function shape(node: Node | null | undefined, expected: string): boolean {
  return !!node && normalized(ASTBuilder.build(node)) === normalized(expected);
}

function unwrap(node: Expression | null | undefined) {
  while (node instanceof ParenthesizedExpression) node = node.expression;
  return node;
}
function id(node: Expression | null | undefined): string | undefined {
  const value = unwrap(node);
  return value instanceof IdentifierExpression ? value.text : undefined;
}
function call(node: Expression | null | undefined): CallExpression | undefined {
  const value = unwrap(node);
  return value instanceof CallExpression ? value : undefined;
}
function callee(node: Expression | null | undefined): string | undefined {
  const value = call(node);
  return value && !value.typeArguments?.length ? id(value.expression) : undefined;
}
function valueOf(stmt: Statement | undefined) {
  return stmt instanceof ReturnStatement ? stmt.value : stmt instanceof ExpressionStatement ? stmt.expression : undefined;
}
function operated(node: Expression | null | undefined, token: Token) {
  const value = unwrap(node);
  return value instanceof BinaryExpression && value.operator === token ? value : undefined;
}
function binding(stmt: Statement | undefined, type: string, flags: CommonFlags = CommonFlags.Const) {
  if (!(stmt instanceof VariableStatement) || stmt.declarations.length !== 1) return;
  const [decl] = stmt.declarations;
  if (decl.flags === flags && !decl.decorators?.length && decl.initializer &&
      (!decl.type || simpleType(decl.type, type)) && plain(decl.name.text))
    return { name: decl.name.text, value: decl.initializer, typed: !!decl.type };
  return;
}
function statements(block: BlockStatement): Statement[] {
  return block.statements.filter(stmt => normalized(ASTBuilder.build(stmt)) !== "");
}

type Bound = { source: Source; decl: DeclarationStatement };
type FunctionBody = { source: Source; fn: FunctionDeclaration; args: string[]; stmts: Statement[] };

function declarations(source: Source): DeclarationStatement[] {
  return source.statements.flatMap(stmt => {
    if (stmt instanceof VariableStatement) return stmt.declarations;
    if (stmt instanceof DeclarationStatement) return [stmt];
    return stmt instanceof ImportStatement ? stmt.declarations ?? [] : [];
  });
}

type DriverNames = {
  buf: string; len: string; pos: string; error: string; prevInput: string; prevIncomplete: string;
  basePtr: string; b0: string; b1: string; b2: string; b3: string; is_incomplete: string;
};
export type Validator = {
  source: Source; fn: FunctionDeclaration; loop: WhileStatement; dispatch: IfStatement;
  last: VariableStatement; names: DriverNames; scratch: string;
};

class Proof {
  readonly scopes = new Map<Source, Map<string, DeclarationStatement>>();
  private readonly sources = new Map<string, Source>();

  constructor(parser: Parser) {
    if (parser.sources.some(source => declarations(source).some(decl => reserved(decl.name.text) &&
        decl.decorators?.some(d => d.decoratorKind === DecoratorKind.Global)))) return;
    for (const source of parser.sources) {
      const decls = declarations(source);
      const scope = new Map(decls.map(decl => [decl.name.text, decl]));
      if (scope.size !== decls.length || decls.some(decl => reserved(decl.name.text)) ||
          source.statements.some(stmt => stmt instanceof ImportStatement &&
            stmt.namespaceName && reserved(stmt.namespaceName.text))) continue;
      this.sources.set(source.internalPath, source);
      this.scopes.set(source, scope);
    }
  }

  private resolve(source: Source, name: string | undefined): Bound | undefined {
    if (!name || !plain(name)) return;
    const decl = this.scopes.get(source)?.get(name);
    if (!decl) return;
    for (const stmt of source.statements) {
      if (!(stmt instanceof ImportStatement)) continue;
      const imported = stmt.declarations?.find(binding => binding === decl);
      if (!imported) continue;
      const owner = this.sources.get(stmt.internalPath);
      const foreign = owner && this.scopes.get(owner)?.get(imported.foreignName.text);
      return owner && foreign && foreign.flags & CommonFlags.Export ? { source: owner, decl: foreign } : undefined;
    }
    return { source, decl };
  }

  private body(ref: Bound | undefined, params: string[], result: string, driver = false): FunctionBody | undefined {
    if (!ref || !(ref.decl instanceof FunctionDeclaration)) return;
    const fn = ref.decl;
    if (!(fn.body instanceof BlockStatement) || fn.flags & ~CommonFlags.Export ||
        fn.typeParameters?.length || !simpleType(fn.signature.returnType ?? undefined, result) ||
        fn.decorators?.some(d => d.args?.length ||
          d.decoratorKind !== DecoratorKind.Inline && !(driver && d.decoratorKind === DecoratorKind.Unsafe)) ||
        fn.signature.parameters.length !== params.length ||
        !fn.signature.parameters.every((p, i) => !p.initializer && simpleType(p.type, params[i]))) return;
    const args = fn.signature.parameters.map(p => p.name.text);
    return distinct(args) ? { source: ref.source, fn, args, stmts: statements(fn.body) } : undefined;
  }

  private function(source: Source, name: string | undefined, params: string[], result = "v128") {
    return this.body(this.resolve(source, name), params, result);
  }

  private constant(source: Source, name: string | undefined, types: string[]) {
    const ref = this.resolve(source, name);
    if (!ref || !(ref.decl instanceof VariableDeclaration)) return;
    const { decl } = ref;
    if (!(decl.flags & CommonFlags.Const) || decl.flags & ~(CommonFlags.Const | CommonFlags.Export) ||
        !decl.initializer || decl.type && !types.some(type => simpleType(decl.type!, type)) ||
        decl.decorators?.some(d => d.decoratorKind !== DecoratorKind.Lazy || d.args?.length)) return;
    return { source: ref.source, value: decl.initializer };
  }

  private number(source: Source, expr: Expression | null | undefined, depth = 12): number | undefined {
    const node = unwrap(expr);
    if (!depth || !node) return;
    if (node instanceof IntegerLiteralExpression) {
      const value = Number(i64_to_string(node.value, true));
      return value <= 255 ? value : undefined;
    }
    if (node instanceof IdentifierExpression) {
      const constant = this.constant(source, node.text, ["u8", "i8", "u32", "i32"]);
      if (!constant) return;
      const value = this.number(constant.source, constant.value, depth - 1);
      return value !== undefined && value >= 0 && value <= 255 ? value : undefined;
    }
    if (node instanceof UnaryPrefixExpression && node.operator === Token.Minus) {
      const value = this.number(source, node.operand, depth - 1);
      return value !== undefined ? -value : undefined;
    }
    if (!(node instanceof BinaryExpression)) return;
    const a = this.number(source, node.left, depth - 1), b = this.number(source, node.right, depth - 1);
    if (a === undefined || b === undefined) return;
    switch (node.operator) {
      case Token.Bar: return a | b;
      case Token.Minus: return a - b;
      case Token.LessThan_LessThan: return b >= 0 && b < 8 ? a << b : undefined;
      default: return undefined;
    }
  }

  private vector(source: Source, expr: Expression | null | undefined, lanes: number[]): boolean {
    const initializer = call(expr);
    if (!initializer || initializer.typeArguments?.length || initializer.args.length !== 16) return false;
    const name = id(initializer.expression);
    if (name !== "v128" && name !== "i8x16") {
      const ctor = this.function(source, name, Array(16).fill("u32"));
      if (!ctor || ctor.stmts.length !== 1 ||
          !shape(ctor.stmts[0], `return v128(${ctor.args.map(arg => "<i8>" + arg).join(",")})`)) return false;
    }
    return initializer.args.every((expr, i) => {
      const n = this.number(source, expr);
      return n !== undefined && n >= -128 && n <= 255 && (n & 255) === lanes[i];
    });
  }

  private splat(source: Source, expr: Expression | null | undefined, byte: number): boolean {
    const node = call(expr);
    if (!node || node.args.length !== 1) return false;
    const template = shape(node.expression, "v128.splat") && node.typeArguments?.length === 1 &&
      simpleType(node.typeArguments[0], "u8");
    return !!(template || shape(node.expression, "i8x16.splat") && !node.typeArguments?.length) &&
      this.number(source, node.args[0]) === byte;
  }

  private mask(source: Source, expr: Expression | null | undefined, byte: number): boolean {
    const node = call(expr);
    if (!node || node.args.length || node.typeArguments?.length) return false;
    const fn = this.function(source, callee(node), []);
    return !!fn && fn.stmts.length === 1 && this.splat(fn.source, valueOf(fn.stmts[0]), byte);
  }

  private previous(source: Source, name: string, depth: number): boolean {
    const fn = this.function(source, name, ["v128", "v128"]);
    if (!fn || fn.stmts.length !== 1) return false;
    const [input, prior] = fn.args;
    const lanes = Array.from({ length: 16 }, (_, i) => i + 16 - depth);
    return shape(fn.stmts[0], `return i8x16.shuffle(${prior}, ${input}, ${lanes.join(",")})`);
  }

  private incomplete(source: Source, name: string): boolean {
    const fn = this.function(source, name, ["v128"]);
    if (!fn || fn.stmts.length !== 2) return false;
    const max = binding(fn.stmts[0], "v128");
    return !!max && distinct([...fn.args, max.name]) &&
      ![...fn.args, max.name].includes(id(call(max.value)?.expression) ?? "") &&
      this.vector(fn.source, max.value, [...Array(13).fill(255), 239, 223, 191]) &&
      shape(fn.stmts[1], `return i8x16.sub_sat_u(${fn.args[0]}, ${max.name})`);
  }

  private highNibble(source: Source, expr: Expression, data: string, inScope: string[]): boolean {
    const op = call(expr);
    const name = callee(op);
    if (!name || inScope.includes(name) || !shape(op, `${name}(${data})`)) return false;
    const fn = this.function(source, name, ["v128"]);
    if (!fn || fn.stmts.length !== 1) return false;
    const mask = call(valueOf(fn.stmts[0]));
    const maskName = callee(mask?.args[1]);
    return !!mask && !!maskName && !fn.args.includes(maskName) &&
      shape(mask, `v128.and(v128.shr<u16>(${fn.args[0]}, 4), ${maskName}())`) &&
      this.mask(fn.source, mask.args[1], 15);
  }

  private table(source: Source, expr: Expression | undefined, bytes: number[], inScope: string[]): boolean {
    const name = callee(expr);
    if (!name || inScope.includes(name) || !shape(expr, `${name}()`)) return false;
    const fn = this.function(source, name, []);
    return !!fn && fn.stmts.length === 1 && this.vector(fn.source, valueOf(fn.stmts[0]), bytes);
  }

  private special(source: Source, name: string): boolean {
    const fn = this.function(source, name, ["v128", "v128"]);
    if (!fn || fn.stmts.length !== 4) return false;
    const [input, prior] = fn.args;
    const defs = fn.stmts.slice(0, 3).map(stmt => binding(stmt, "v128"));
    if (!defs.every(def => def !== undefined)) return false;
    const locals = [...fn.args, ...defs.map(def => def.name)];
    if (!distinct(locals)) return false;
    const [first, second, third] = defs.map(def => call(def.value));
    if (![first, second, third].every(op => op && !op.typeArguments?.length && op.args.length === 2 &&
        shape(op.expression, "i8x16.swizzle")) || !first || !second || !third) return false;
    const low = call(second.args[1]), lowMask = callee(low?.args[1]);
    if (!low || !lowMask || locals.includes(lowMask) ||
        !shape(low, `v128.and(${prior}, ${lowMask}())`) || !this.mask(fn.source, low.args[1], 15)) return false;
    // Keiser–Lemire's high/low nibble intersection. The constant values
    // can be spelled as literals or assembled from any pure byte flags.
    const [a, b, c] = defs.map(def => def.name);
    return this.highNibble(fn.source, first.args[1], prior, locals) &&
      this.highNibble(fn.source, third.args[1], input, locals) &&
      this.table(fn.source, first.args[0], [...Array(8).fill(2), 128, 128, 128, 128, 33, 1, 21, 73], locals) &&
      this.table(fn.source, second.args[0], [231, 163, 131, 131, 139, 203, 203, 203, 203, 203, 203, 203, 203, 219, 203, 203], locals) &&
      this.table(fn.source, third.args[0], [...Array(8).fill(1), 230, 174, 186, 186, 1, 1, 1, 1], locals) &&
      shape(fn.stmts[3], `return v128.and(v128.and(${a}, ${b}), ${c})`);
  }

  private lengths(source: Source, name: string): boolean {
    const fn = this.function(source, name, ["v128", "v128", "v128"]);
    if (!fn || fn.stmts.length !== 6) return false;
    const [input, prior, special] = fn.args;
    const defs = fn.stmts.slice(0, 5).map(stmt => binding(stmt, "v128"));
    if (!defs.every(def => def !== undefined)) return false;
    const locals = [...fn.args, ...defs.map(def => def.name)];
    if (!distinct(locals)) return false;
    for (let i = 0; i < 2; ++i) {
      const shift = callee(defs[i].value);
      const subtract = call(defs[i + 2].value);
      const threshold = id(subtract?.args[1]);
      if (!shift || !threshold || locals.includes(shift) || locals.includes(threshold) ||
          !shape(defs[i].value, `${shift}(${input}, ${prior})`) || !this.previous(fn.source, shift, i + 2) ||
          !shape(subtract, `i8x16.sub_sat_u(${defs[i].name}, ${threshold})`)) return false;
      const constant = this.constant(fn.source, threshold, ["v128"]);
      if (!constant || !this.splat(constant.source, constant.value, i === 0 ? 96 : 112)) return false;
    }
    const [a, b, carry] = defs.slice(2).map(def => def.name);
    const mask = call(defs[4].value)?.args[1], maskName = callee(mask);
    return !!maskName && !locals.includes(maskName) && this.mask(fn.source, mask, 128) &&
      shape(defs[4].value, `v128.and(v128.or(${a}, ${b}), ${maskName}())`) &&
      shape(fn.stmts[5], `return v128.xor(${carry}, ${special})`);
  }

  private chunk(source: Source, name: string): boolean {
    const fn = this.function(source, name, ["v128", "v128", "v128"]);
    if (!fn || fn.stmts.length !== 3) return false;
    const [input, prior, error] = fn.args;
    const lookback = binding(fn.stmts[0], "v128"), special = binding(fn.stmts[1], "v128");
    if (!lookback || !special) return false;
    const shift = callee(lookback.value), edge = callee(special.value);
    const length = callee(call(valueOf(fn.stmts[2]))?.args[1]);
    if (!shift || !edge || !length ||
        !distinct([...fn.args, lookback.name, special.name, shift, edge, length])) return false;
    return shape(lookback.value, `${shift}(${input}, ${prior})`) && this.previous(fn.source, shift, 1) &&
      shape(special.value, `${edge}(${input}, ${lookback.name})`) && this.special(fn.source, edge) &&
      shape(fn.stmts[2], `return v128.or(${error}, ${length}(${input}, ${prior}, ${special.name}))`) &&
      this.lengths(fn.source, length);
  }

  private dirty(source: Source, name: string): boolean {
    const fn = this.function(source, name, Array(7).fill("v128"));
    if (!fn) return false;
    const [a, b, c, d, prior, incomplete, error] = fn.args;
    const split = fn.stmts[8];
    const sequential = split instanceof IfStatement && split.ifTrue instanceof BlockStatement ?
      statements(split.ifTrue) : fn.stmts;
    const worker = callee(operated(valueOf(sequential[0]), Token.Equals)?.right);
    if (!worker || fn.args.includes(worker) || !this.chunk(fn.source, worker)) return false;
    const apply = [a, b, c, d].map((block, i) =>
      `${error} = ${worker}(${block}, ${[prior, a, b, c][i]}, ${error})`);
    const all = [...apply, `return ${error}`];
    if (sequential === fn.stmts)
      return all.length === sequential.length && all.every((part, i) => shape(sequential[i], part));
    if (!(split instanceof IfStatement) || split.ifFalse ||
        !all.every((part, i) => shape(sequential[i], part)) || sequential.length !== all.length) return false;
    const masks = fn.stmts.slice(0, 4).map(stmt => binding(stmt, "i32"));
    const flags = fn.stmts.slice(4, 8).map(stmt => binding(stmt, "bool"));
    if (!masks.every(mask => mask !== undefined) || !flags.every(flag => flag !== undefined)) return false;
    const [d0, d1, d2, d3] = flags.map(flag => flag.name);
    const branch = fn.stmts[11];
    const assignment = branch instanceof IfStatement && operated(valueOf(branch.ifTrue), Token.Equals);
    const edge = assignment && callee(call(assignment.right)?.args[1]);
    if (!edge || !distinct([...fn.args, worker, edge, ...masks.map(mask => mask.name), d0, d1, d2, d3]) ||
        !this.incomplete(fn.source, edge) ||
        !masks.every((mask, i) => shape(mask.value, `i8x16.bitmask(${fn.args[i]})`)) ||
        !flags.every((flag, i) => shape(flag.value, `${masks[i].name} != 0`)) ||
        !shape(split.condition, `${d0} & ${d1} & ${d2} & ${d3}`)) return false;
    const rest = [
      `if (!${d0}) ${error} = v128.or(${error}, ${incomplete})`,
      ...[d0, d1, d2, d3].flatMap((flag, i) => {
        const chunk = `if (${flag}) ${apply[i]}`;
        return i === 3 ? [chunk] : [chunk,
          `if (${flag} && !${flags[i + 1].name}) ${error} = v128.or(${error}, ${edge}(${fn.args[i]}))`];
      }),
      `return ${error}`,
    ];
    return fn.stmts.length === rest.length + 9 && rest.every((part, i) => shape(fn.stmts[i + 9], part));
  }

  private ascii(source: Source, name: string): boolean {
    const fn = this.function(source, name, Array(4).fill("v128"), "bool");
    if (!fn || fn.stmts.length !== 2) return false;
    const [a, b, c, d] = fn.args;
    const all = binding(fn.stmts[0], "v128");
    if (!all || !distinct([...fn.args, all.name]) ||
        !shape(all.value, `v128.or(v128.or(${a}, ${b}), v128.or(${c}, ${d}))`)) return false;
    return shape(fn.stmts[1], `return i8x16.bitmask(${all.name}) == 0`) ||
      shape(fn.stmts[1], `return !v128.any_true(v128.and(${all.name}, v128.splat<u8>(128)))`);
  }

  private tailAscii(source: Source, name: string): boolean {
    const fn = this.function(source, name, ["usize", "i32", "i32"], "bool");
    if (!fn || fn.stmts.length !== 3) return false;
    const [buf, pos, len] = fn.args;
    return shape(fn.stmts[0], `while (${pos} + 8 <= ${len}) {
      if (load<u64>(${buf} + <usize>${pos}) & 9259542123273814144) return false;
      ${pos} += 8;
    }`) && shape(fn.stmts[1], `while (${pos} < ${len}) {
      if (load<u8>(${buf} + <usize>${pos}) & 128) return false;
      ${pos}++;
    }`) && shape(fn.stmts[2], "return true");
  }

  match(source: Source, fn: FunctionDeclaration): Validator | undefined {
    const parsed = this.body({ source, decl: fn }, ["usize", "i32"], "bool", true);
    if (!parsed || parsed.stmts.length !== 7) return;
    const [buf, len] = parsed.args;
    const [posDecl, errDecl, prevDecl, pendingDecl, loop, tail, result] = parsed.stmts;
    const pos = binding(posDecl, "i32", CommonFlags.Let);
    const error = binding(errDecl, "v128", CommonFlags.Let);
    const prev = binding(prevDecl, "v128", CommonFlags.Let);
    const pending = binding(pendingDecl, "v128", CommonFlags.Let);
    if (!pos?.typed || !shape(pos.value, "0") || !error || !prev || !pending ||
        ![error, prev, pending].every(def => this.splat(source, def.value, 0)) ||
        !(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement) ||
        !shape(loop.condition, `${pos.name} + 64 <= ${len}`) ||
        !(tail instanceof IfStatement) || !(tail.ifTrue instanceof BlockStatement)) return;
    const body = statements(loop.body);
    const base = binding(body[0], "usize");
    const blocks = body.slice(1, 5).map(stmt => binding(stmt, "v128"));
    const branch = body[5];
    const last = body[4];
    if (body.length !== 8 || !(last instanceof VariableStatement) || !base ||
        !shape(base.value, `${buf} + <usize>${pos.name}`) ||
        !blocks.every(block => block !== undefined) || !(branch instanceof IfStatement) ||
        !(branch.ifFalse instanceof BlockStatement)) return;
    const old = statements(branch.ifFalse);
    const ascii = callee(branch.condition);
    const dirty = callee(operated(valueOf(old[0]), Token.Equals)?.right);
    const incomplete = callee(operated(valueOf(old[1]), Token.Equals)?.right);
    if (!ascii || !dirty || !incomplete) return;
    const ready = blocks.map(block => block.name);
    const [b0, b1, b2, b3] = ready;
    const [position, status, previous, need, basePtr] = [pos, error, prev, pending, base].map(def => def.name);
    const names: DriverNames = { buf, len, pos: position, error: status, prevInput: previous, prevIncomplete: need,
      basePtr, b0, b1, b2, b3, is_incomplete: incomplete };
    const accum = `${status} = v128.or(${status}, ${need})`;
    const turn = (vectors: string[]) => `${status} = ${dirty}(${vectors.join(",")}, ${previous}, ${need}, ${status})`;
    if (!distinct([...Object.values(names), ascii, dirty]) ||
        !blocks.every((block, i) => shape(block.value, `v128.load(${basePtr}${i ? `, ${i * 16}` : ""})`)) ||
        !shape(branch, `if (${ascii}(${ready.join(",")})) {
          ${accum};
          ${need} = v128.splat<u8>(0);
        } else {
          ${turn(ready)};
          ${need} = ${incomplete}(${b3});
        }`) ||
        !shape(body[6], `${previous} = ${b3}`) || !shape(body[7], `${position} += 64`)) return;

    const suffix = statements(tail.ifTrue);
    const remaining = binding(suffix[0], "i32");
    const shortcut = suffix[1];
    const tailAscii = shortcut instanceof IfStatement &&
      callee(operated(shortcut.condition, Token.Ampersand_Ampersand)?.right);
    const scratch = id(call(valueOf(suffix[2]))?.args[0]);
    const tailBlocks = suffix.slice(4, 8).map(stmt => binding(stmt, "v128"));
    if (!remaining || !tailAscii || !scratch || !tailBlocks.every(block => block !== undefined) ||
        !distinct([buf, len, position, status, previous, need, ...tailBlocks.map(block => block.name),
          remaining.name, ascii, dirty, incomplete, tailAscii, scratch]) ||
        !distinct([...Object.values(names), ascii, dirty, tailAscii, scratch]) ||
        !shape(remaining.value, `${len} - ${position}`)) return;
    const fixedScratch = this.constant(source, scratch, ["usize"]);
    const t = tailBlocks.map(block => block.name);
    const tailCond = `${remaining.name} <= 16 && !v128.any_true(${need}) && ${tailAscii}(${buf},${position},${len})`;
    const expected = [
      `if (${tailCond}) return !v128.any_true(${status})`,
      `memory.fill(${scratch},0,64)`,
      `memory.copy(${scratch},${buf} + <usize>${position}, <usize>${remaining.name})`,
    ];
    if (!fixedScratch || !shape(fixedScratch.value, "memory.data(64)") ||
        !shape(tail.condition, `${position} < ${len}`) ||
        !shape(tail.ifFalse, `{ ${accum} }`) || suffix.length !== 9 ||
        !expected.every((text, i) => shape(suffix[i + 1], text)) ||
        !tailBlocks.every((block, i) => shape(block.value, `v128.load(${scratch}${i ? `, ${i * 16}` : ""})`)) ||
        !shape(suffix[8], `if (${ascii}(${t.join(",")})) { ${accum}; } else {
          ${turn(t)};
          ${need} = ${incomplete}(${t[3]});
          ${accum};
        }`) || !shape(result, `return !v128.any_true(${status})`) ||
        !this.ascii(source, ascii) || !this.dirty(source, dirty) ||
        !this.incomplete(source, incomplete) || !this.tailAscii(source, tailAscii)) return;
    return { source, fn, loop, dispatch: branch, last, names, scratch };
  }
}

export function* matchedValidators(parser: Parser): Iterable<Validator> {
  const proof = new Proof(parser);
  for (const source of proof.scopes.keys())
    for (const fn of source.statements) {
      if (!(fn instanceof FunctionDeclaration)) continue;
      const fit = proof.match(source, fn);
      if (fit) yield fit;
    }
}
