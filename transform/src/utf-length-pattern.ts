import {
  BlockStatement, CommonFlags, DeclarationStatement, DecoratorKind,
  FunctionDeclaration, IfStatement, ImportStatement, Parser, Statement, Source,
  VariableDeclaration, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { buildProofText, simpleType, walk } from "./source-tree.js";

// Prove the two active paths that the wider scan can replace. In SIMD builds
// a separately guarded scalar prefilter is dead, but the scalar tail is live
// and must validate the same lead/trail pairs and return the same invalid count.
const pattern = `
function measure(v: v128): i32 {
  const short = i16x8.ge_u(v, v128.splat<u16>(128));
  const long = i16x8.ge_u(v, v128.splat<u16>(2048));
  let bytes = 8 + popcnt<i32>(i16x8.bitmask(short)) + popcnt<i32>(i16x8.bitmask(long));
  const tags = i16x8.eq(v128.and(v, v128.splat<u16>(63488)), v128.splat<u16>(55296));
  const mask = <u32>i16x8.bitmask(tags);
  if (mask) {
    const trail = i16x8.eq(v128.and(v, v128.splat<u16>(64512)), v128.splat<u16>(56320));
    const low = <u32>i16x8.bitmask(trail);
    const high = mask ^ low;
    if (low != (high << 1)) return -1;
    bytes -= 2 * popcnt<i32>(low);
  }
  return bytes;
}
function count(src: usize, len: i32): i32 {
  if (len <= 0) return 0;
  let pos: i32 = 0;
  let size: i32 = 0;
  if (ASC_FEATURE_SIMD) {
    while (pos + 32 <= len) {
      const base = src + (<usize>pos << 1);
      const a = v128.load(base);
      const b = v128.load(base, 16);
      const c = v128.load(base, 32);
      const d = v128.load(base, 48);
      const any = v128.or(v128.or(a, b), v128.or(c, d));
      if (!v128.any_true(v128.and(any, v128.splat<u16>(65408)))) {
        size += 32;
        pos += 32;
        continue;
      }
      ${[0, 1, 2, 3].map((lane) => `
      const cost${lane} = measure(${"abcd"[lane]});
      if (cost${lane} < 0) break;`).join("")}
      size += cost0 + cost1 + cost2 + cost3;
      pos += 32;
    }
    while (pos + 8 <= len) {
      const cost = measure(v128.load(src + (<usize>pos << 1)));
      if (cost < 0) break;
      size += cost;
      pos += 8;
    }
  }
  while (pos < len) {
    const word: u32 = load<u16>(src + (<usize>pos << 1));
    if (word < 128) { size += 1; pos += 1; }
    else if (word < 2048) { size += 2; pos += 1; }
    else if (word < 55296 || word >= 57344) { size += 3; pos += 1; }
    else if (word < 56320) {
      if (pos + 1 >= len) return 0;
      const trail: u32 = load<u16>(src + (<usize>(pos + 1) << 1));
      if (trail < 56320 || trail >= 57344) return 0;
      size += 4;
      pos += 2;
    } else {
      return 0;
    }
  }
  return size;
}
`;

const reserved = new Set([
  "v128", "i8x16", "i16x8", "i32x4", "i8", "u16", "usize", "i32", "u32", "u64",
  "ASC_FEATURE_SIMD", "load", "popcnt", "min", "memory",
  "__lengthHigh", "__lengthLow", "__lengthTags", "__lengthWidths", "__lengthCarry", "__lengthSeams",
]);
const identifier = /[A-Za-z_$][\w$]*/g;

// Slots are deliberately outside the grammar of identifiers. An unresolved
// name can never impersonate a local or the separately proven helper.
function bodyKey(fn: FunctionDeclaration, statements: Statement[], external: ReadonlyMap<string, string>): string | undefined {
  const bindings = new Map<string, string>();
  let safe = true;
  const bind = (name: string) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(name) || reserved.has(name) || bindings.has(name)) safe = false;
    bindings.set(name, `#${bindings.size}`);
  };
  for (const param of fn.signature.parameters) bind(param.name.text);
  for (const stmt of statements) walk(stmt, node => {
    if (node instanceof VariableDeclaration) bind(node.name.text);
  });
  if (!safe) return;
  const printed = statements.map(buildProofText);
  if (printed.includes(undefined)) return;
  return printed.map(text => text!
    .replace(identifier, name => bindings.get(name) ?? external.get(name) ?? name)
    .replace(/\s+/g, " ").trim()).join("\n");
}

let keys: { helper: string; counter: string } | undefined;
function patternKeys() {
  if (keys) return keys;
  const parser = new Parser();
  parser.parseFile(pattern, "utf-length-pattern.ts", true);
  const [helper, counter] = parser.sources[0].statements as FunctionDeclaration[];
  return keys = {
    helper: bodyKey(helper, (helper.body as BlockStatement).statements, new Map())!,
    counter: bodyKey(counter, (counter.body as BlockStatement).statements, new Map([["measure", "#width"]]))!,
  };
}

function bindingsOf(owner: Source): DeclarationStatement[] {
  return owner.statements.flatMap(stmt => {
    if (stmt instanceof VariableStatement) return stmt.declarations;
    if (stmt instanceof DeclarationStatement) return [stmt];
    return stmt instanceof ImportStatement ? stmt.declarations ?? [] : [];
  });
}

function signature(fn: FunctionDeclaration, types: string[]): boolean {
  return fn instanceof FunctionDeclaration && fn.body instanceof BlockStatement &&
    !(fn.flags & ~CommonFlags.Export) && !fn.typeParameters?.length &&
    simpleType(fn.signature.returnType ?? undefined, "i32") &&
    fn.signature.parameters.length === types.length &&
    fn.signature.parameters.every((param, i) => !param.initializer && simpleType(param.type, types[i]));
}

export function* matchUtfLengthCounters(parser: Parser) {
  // Decorated globals from other user sources can change builtin bindings.
  const globalShadow = parser.sources.some(source => bindingsOf(source).some(binding =>
    reserved.has(binding.name.text) &&
    binding.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global)));
  if (globalShadow) return;

  for (const owner of parser.sources) {
    if (!owner.text.includes("ASC_FEATURE_SIMD") || !owner.text.includes("popcnt")) continue;
    const bindings = bindingsOf(owner);
    if (bindings.some(binding => reserved.has(binding.name.text)) ||
        owner.statements.some(stmt => stmt instanceof ImportStatement &&
          stmt.namespaceName && reserved.has(stmt.namespaceName.text))) continue;

    const constants = new Map<string, string>();
    for (const binding of bindings) {
      if (!(binding instanceof VariableDeclaration) || binding.flags !== CommonFlags.Const ||
          !simpleType(binding.type ?? undefined, "v128") || !binding.initializer ||
          binding.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Lazy || decorator.args?.length)) continue;
      const init = buildProofText(binding.initializer)?.trim();
      if (init !== undefined && /^v128\.splat<u16>\(\d+\)$/.test(init)) constants.set(binding.name.text, init);
    }
    const expected = patternKeys();
    const known = new Map(constants);
    for (const binding of bindings) {
      if (!(binding instanceof FunctionDeclaration) || !signature(binding, ["v128"]) ||
          binding.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Inline || decorator.args?.length)) continue;
      const body = (binding.body as BlockStatement).statements;
      if (bodyKey(binding, body, constants) === expected.helper) known.set(binding.name.text, "#width");
    }
    if (known.size === constants.size) continue;

    for (const binding of bindings) {
      if (!(binding instanceof FunctionDeclaration) || !signature(binding, ["usize", "i32"]) ||
          binding.decorators?.length) continue;
      const body = binding.body as BlockStatement;
      const wide = body.statements[3];
      if (!(wide instanceof IfStatement) || !(wide.ifTrue instanceof BlockStatement)) continue;
      const spare = body.statements[4];
      const guarded = spare instanceof IfStatement && !spare.ifFalse &&
        buildProofText(spare.condition)?.trim() === "!ASC_FEATURE_SIMD";
      if (guarded) {
        let lexical = true;
        walk(spare, node => {
          if (node instanceof DeclarationStatement &&
              (!(node instanceof VariableDeclaration) || !(node.flags & (CommonFlags.Const | CommonFlags.Let)) ||
               node.decorators?.length)) lexical = false;
        });
        if (!lexical) continue;
      }
      const active = guarded ? [...body.statements.slice(0, 4), ...body.statements.slice(5)] : body.statements;
      if (bodyKey(binding, active, known) !== expected.counter) continue;
      const [src, len] = binding.signature.parameters.map(param => param.name.text);
      const [cursor, total] = body.statements.slice(1, 3).map(stmt =>
        (stmt as VariableStatement).declarations[0].name.text);
      yield { owner, body, wide: wide.ifTrue, src, len, cursor, total };
    }
  }
}
