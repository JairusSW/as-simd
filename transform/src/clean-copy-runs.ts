import {
  ASTBuilder, BlockStatement, BreakStatement, CallExpression, CommonFlags, DeclarationStatement,
  DecoratorKind, Expression, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement,
  ParenthesizedExpression, Parser, PropertyAccessExpression, Source, SourceKind, Tokenizer, VariableStatement,
  WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

const intrinsics = new Set(["load", "store", "i8x16", "i16x8", "v128", "usize", "i8", "u8", "i16", "u16", "u64"]);
const reserved = (name: string) => intrinsics.has(name) || name.startsWith("__asSimdCopy");
const key = (expr: Expression) => ASTBuilder.build(expr).replace(/\s+/g, "");

function unwrap(expr: Expression): Expression {
  return expr instanceof ParenthesizedExpression ? unwrap(expr.expression) : expr;
}

function name(expr: Expression): string | undefined {
  expr = unwrap(expr);
  return expr instanceof IdentifierExpression ? expr.text : undefined;
}

function call(expr: Expression, worker?: string): CallExpression | undefined {
  expr = unwrap(expr);
  if (!(expr instanceof CallExpression) || expr.typeArguments?.length) return;
  const callee = expr.expression;
  if (!(callee instanceof PropertyAccessExpression)) return;
  if (worker && `${name(callee.expression)}.${callee.property.text}` !== worker) return;
  return expr;
}

function literal(expr: Expression): number | undefined {
  const text = key(unwrap(expr));
  const match = /^(?:([iu](?:8|16))\((-?\d+)\)|<([iu](?:8|16))>(-?\d+)|(-?\d+))$/.exec(text);
  if (!match) return;
  const value = Number(match[2] ?? match[4] ?? match[5]);
  if (!Number.isSafeInteger(value)) return;
  const cast = match[1] ?? match[3];
  return cast ? value & (cast.endsWith("8") ? 255 : 65535) : value;
}

function splat(expr: Expression, bits: number): number | undefined {
  const fill = call(expr, `i${bits}x${128 / bits}.splat`);
  if (fill?.args.length !== 1) return;
  const value = literal(fill.args[0]);
  return value === undefined ? undefined : value & ((1 << bits) - 1);
}

function declarations(source: Source): DeclarationStatement[] {
  return source.statements.flatMap(stmt => {
    if (stmt instanceof VariableStatement) return stmt.declarations;
    if (stmt instanceof DeclarationStatement) return [stmt];
    return stmt instanceof ImportStatement ? stmt.declarations ?? [] : [];
  });
}

export interface CleanCopy {
  loop: WhileStatement;
  src: string;
  dst: string;
  markers: number[];
  threshold: number;
  signed: boolean;
  reject?: { mask: number; value: number };
}

function match(loop: WhileStatement, pointers: Set<string>, constants: Map<string, Expression>): CleanCopy | undefined {
  if (!(loop.body instanceof BlockStatement)) return;
  const statements = loop.body.statements.filter(stmt => !/^;?$/.test(ASTBuilder.build(stmt).trim()));
  const local = new Map<string, Expression>();
  let i = 0;
  for (; i < statements.length; i++) {
    const stmt = statements[i];
    if (!(stmt instanceof VariableStatement) || stmt.declarations.length !== 1) break;
    const [decl] = stmt.declarations;
    const id = decl.name.text;
    if (decl.flags !== CommonFlags.Const || decl.decorators?.length ||
        !decl.initializer || (decl.type && !simpleType(decl.type, "v128")) ||
        reserved(id) || pointers.has(id) || constants.has(id) || local.has(id) ||
        !/^[A-Za-z_$][\w$]*$/.test(id)) return;
    local.set(id, decl.initializer);
  }
  if (local.size < 3 || local.size > 8 || statements.length - i !== 5) return;
  const ordered = [...local];
  const [[first, firstValue], [second, secondValue], [packed, packedValue]] = ordered;
  const start = /^load<v128>\(([A-Za-z_$][\w$]*)(?:,0)?\)$/.exec(key(firstValue));
  if (!start || !pointers.has(start[1])) return;
  const src = start[1];
  if (key(secondValue) !== `load<v128>(${src},16)` ||
      key(packedValue) !== `i8x16.narrow_i16x8_s(${first},${second})`) return;
  const branch = statements[i];
  if (!(branch instanceof IfStatement) || branch.ifFalse) return;
  const stop = branch.ifTrue instanceof BlockStatement && branch.ifTrue.statements.length === 1
    ? branch.ifTrue.statements[0] : branch.ifTrue;
  if (!(stop instanceof BreakStatement) || stop.label) return;
  const any = call(branch.condition, "v128.any_true");
  if (any?.args.length !== 1) return;
  // Expand only previously checked locals. No calls or memory operations
  // can be hidden inside the classifier we remove.
  const seen = new Set([first, second, packed]);
  const terms: CallExpression[] = [];
  function gather(expr: Expression, before: number, depth: number): boolean {
    if (depth > 16) return false;
    const id = name(expr);
    if (id && local.has(id)) {
      const index = ordered.findIndex(([binding]) => binding === id);
      if (seen.has(id) || index >= before) return false;
      seen.add(id);
      return gather(ordered[index][1], index, depth + 1);
    }
    const term = call(expr);
    if (!term) return false;
    if (call(term, "v128.or")) return term.args.length === 2 && term.args.every(arg => gather(arg, before, depth + 1));
    terms.push(term);
    return true;
  }
  if (!gather(any.args[0], local.size, 0) || seen.size !== local.size || (terms.length < 1 || terms.length > 7)) return;

  const markerOf = (arg: Expression, bits: number) => splat(constants.get(name(arg) ?? "") ?? arg, bits);
  const markers: number[] = [];
  const rejects = new Map<string, { mask: number; value: number }>();
  let threshold: number | undefined;
  let signed = false;
  for (const term of terms) {
    const [left, right] = term.args;
    if (term.args.length !== 2) return;
    const op = term.expression as PropertyAccessExpression;
    const worker = `${name(op.expression)}.${op.property.text}`;
    if (name(left) === packed) {
      const v = markerOf(right, 8);
      if (v === undefined) return;
      if (worker === "i8x16.eq" && v < 127) markers.push(v);
      else if ((worker === "i8x16.lt_s" || worker === "i8x16.lt_u") && threshold === undefined && v > 0 && v <= 127) {
        threshold = v;
        signed = worker === "i8x16.lt_s";
      } else return;
      continue;
    }
    const and = call(left, "v128.and");
    if (worker !== "i16x8.eq" || and?.args.length !== 2) return;
    const input = name(and.args[0]);
    const mask = markerOf(and.args[1], 16);
    const value = markerOf(right, 16);
    if ((input !== first && input !== second) || rejects.has(input) ||
        mask === undefined || value === undefined || (value & mask) !== value) return;
    rejects.set(input, { mask, value });
  }
  const reject = rejects.get(first);
  if (threshold === undefined || markers.length > 4 ||
      (rejects.size && (!reject || reject.mask !== rejects.get(second)?.mask || reject.value !== rejects.get(second)?.value))) return;

  const print = (index: number) => ASTBuilder.build(statements[index]).replace(/\s+/g, "").replace(/;$/, "");
  const store = /^store<v128>\(([A-Za-z_$][\w$]*),/.exec(print(i + 1));
  const dst = store?.[1];
  if (!dst || dst === src || !pointers.has(dst)) return;
  const put = print(i + 1);
  if ((put !== `store<v128>(${dst},${first})` && put !== `store<v128>(${dst},${first},0)`) ||
      print(i + 2) !== `store<v128>(${dst},${second},16)` ||
      print(i + 3) !== `${src}+=32` || print(i + 4) !== `${dst}+=32`) return;
  return { loop, src, dst, markers: markers.sort((a, b) => a - b), threshold, signed, reject };
}

export function* cleanCopyRuns(parser: Parser) {
  const candidates = parser.sources.filter(source => source.text.includes("narrow_i16x8_s") && source.text.includes("store"));
  if (!candidates.length || parser.sources.some(source => declarations(source).some(binding =>
    reserved(binding.name.text) && binding.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global)))) return;
  for (const owner of candidates) {
    const bindings = declarations(owner);
    if (bindings.some(binding => reserved(binding.name.text)) || owner.statements.some(stmt =>
      stmt instanceof ImportStatement && stmt.namespaceName && reserved(stmt.namespaceName.text))) continue;
    const constants = new Map<string, Expression>();
    for (const stmt of owner.statements) {
      if (!(stmt instanceof VariableStatement)) continue;
      for (const decl of stmt.declarations) {
        if (decl.flags !== CommonFlags.Const || !decl.initializer ||
            decl.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Lazy || decorator.args?.length) ||
            (decl.type && !simpleType(decl.type, "v128"))) continue;
        if (splat(decl.initializer, 8) !== undefined || splat(decl.initializer, 16) !== undefined) {
          constants.set(decl.name.text, decl.initializer);
        }
      }
    }
    for (const fn of owner.statements) {
      if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement) || fn.typeParameters?.length ||
          fn.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Inline || decorator.args?.length)) continue;
      const pointers = new Set(fn.signature.parameters.filter(param => simpleType(param.type, "usize"))
        .map(param => param.name.text));
      if (pointers.size < 2) continue;
      let shadowed = fn.signature.parameters.some(param => reserved(param.name.text) || constants.has(param.name.text));
      walk(fn.body, node => {
        if (node instanceof DeclarationStatement &&
            (reserved(node.name.text) || pointers.has(node.name.text) || constants.has(node.name.text))) shadowed = true;
      });
      if (shadowed) continue;
      for (const stmt of fn.body.statements) {
        if (!(stmt instanceof WhileStatement)) continue;
        const plan = match(stmt, pointers, constants);
        if (plan) yield { owner, plan };
      }
    }
  }
}

const repeat = (lane: number) => `0x${(lane & 65535).toString(16).padStart(4, "0").repeat(4)}`;
const top = repeat(0x8000);

export function lowerCleanCopy(parser: Parser, owner: Source, plan: CleanCopy): boolean {
  const { loop, markers, threshold, signed, reject, src, dst } = plan;
  const words = Array.from({ length: 4 }, (_, i) => "__asSimdCopy" + i);
  // A borrow can mark a neighboring lane only when a zero lane already
  // exists. This loop consumes the any-lane result, never the lane mask.
  const isZero = (value: string) => `( (${value}) - 0x0001000100010001 ) & ~(${value})`;
  const events = (word: string) => [
    `~((${word} | ${top}) - ${repeat(threshold)})${signed ? "" : ` & ~${word}`}`,
    ...markers.map(marker => isZero(`${word} ^ ${repeat(marker)}`)),
    ...(signed ? [word] : []),
    ...(reject ? [isZero(`(${word} & ${repeat(reject.mask)}) ^ ${repeat(reject.value)}`)] : []),
  ].map(term => `(${term})`).join(" | ");
  // Finish reading the tile before its first store. Checking the upper
  // half of each destination vector first preserves a trapping store's
  // all-or-nothing effect without changing earlier successful stores.
  const text = `function __asSimdCopy(): void { while (true) {
    ${words.map((word, i) => `const ${word} = load<u64>(${src}, ${8 * i});`).join("\n")}
    if ((${words.map(word => `(${events(word)})`).join(" | ")}) & ${top}) break;
    store<u64>(${dst}, ${words[1]}, 8);
    store<u64>(${dst}, ${words[0]});
    store<u64>(${dst}, ${words[3]}, 24);
    store<u64>(${dst}, ${words[2]}, 16);
    ${src} += 32;
    ${dst} += 32;
  } }`;
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    // Parse the break in the original loop context.
    const block = parser.parseTopLevelStatement(new Tokenizer(new Source(SourceKind.User, owner.normalizedPath,
      text)));
    if (!(block instanceof FunctionDeclaration) || !(block.body instanceof BlockStatement)) return false;
    const lowered = block.body.statements[0];
    if (!(lowered instanceof WhileStatement)) return false;
    loop.body = lowered.body;
    return true;
  } finally {
    parser.currentSource = previous;
  }
}
