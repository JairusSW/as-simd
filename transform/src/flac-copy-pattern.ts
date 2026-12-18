import {
  ASTBuilder, BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, DecoratorKind,
  ForOfStatement, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement, IntegerLiteralExpression, Node,
  ParameterNode, ParenthesizedExpression, Parser, Source, Token, TypeParameterNode, UnaryPostfixExpression,
  UnaryPrefixExpression, VariableDeclaration, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

// Contracts for the parts bypassed by fusion. Match bindings and statements
// rather than names, paths, or the complete encoder body. Only the outlined
// schedules also need a header that cannot write to a guarded input or table.
const contracts = `
@inline function union(v: v128): u32 {
  return u32(i16x8.extract_lane_u(v, 0)) | u32(i16x8.extract_lane_u(v, 1)) |
         u32(i16x8.extract_lane_u(v, 2)) | u32(i16x8.extract_lane_u(v, 3)) |
         u32(i16x8.extract_lane_u(v, 4)) | u32(i16x8.extract_lane_u(v, 5)) |
         u32(i16x8.extract_lane_u(v, 6)) | u32(i16x8.extract_lane_u(v, 7));
}

function wastedBits(p: usize, n: u32): u32 {
  let bits: u32 = 0;
  let lanes = i16x8.splat(0), blocks = n >> 3;
  while (blocks--) {
    const v = v128.load(p);
    if (HAND) lanes = v128.or(lanes, v);
    else bits |= union(v);
    p += 16;
  }
  if (HAND) bits = union(lanes);
  for (let i: u32 = 0; i < (n & 7); i++) bits |= load<u16>(p + i * 2);
  return min<u32>(ctz(bits), 15);
}

const crcTable = memory.data(512);
let initialized = false;
function frameChecksum(frame: usize, end: usize): u16 {
  if (!initialized) {
    for (let i: u32 = 0; i < 256; i++) {
      let v = i << 8;
      for (let j = 0; j < 8; j++) v = (v << 1) ^ ((v & 0x8000) ? 0x8005 : 0);
      store<u16>(crcTable + 2 * i, u16(v));
    }
    initialized = true;
  }
  let crc: u32 = 0;
  for (let p = frame; p < end; p++)
    crc = (crc << 8) ^ load<u16>(crcTable + 2 * (((crc >> 8) ^ load<u8>(p)) & 255));
  return u16(crc);
}

function subframe(p: usize, out: usize, n: u32): usize {
  const wasted = wastedBits(p, n);
  store<u8>(out++, wasted ? 3 : 2);
  if (!wasted) {
    let groups = n >> 3;
    while (groups--) {
      const v = v128.load(p);
      v128.store(out, i8x16.shuffle(v, v, 1,0,3,2,5,4,7,6,9,8,11,10,13,12,15,14));
      p += 16; out += 16;
    }
    for (let i: u32 = 0; i < (n & 7); i++) {
      store<u16>(out, bswap<u16>(load<u16>(p))); p += 2; out += 2;
    }
    return out;
  }

  return out;
}
export function encode(p: usize, n: u32, dst: usize): u32 {
  if (n < 16 || n > 65535) return 0;
  memory.fill(dst, 0, 42);
  store<u32>(dst, 0x43614c66);
  store<u8>(dst, 0x80, 4); // last metadata block, STREAMINFO
  store<u8>(dst, 34, 7);
  store<u16>(dst, bswap<u16>(u16(n)), 8);
  store<u16>(dst, bswap<u16>(u16(n)), 10);
  store<u64>(dst, bswap<u64>((u64(8000) << 44) | (u64(15) << 36) | n), 18);
  const frame = dst + 42;
  store<u32>(frame, 0x0870f8ff); // fixed block, explicit 16-bit length, mono
  store<u8>(frame, 0, 4);
  store<u16>(frame, bswap<u16>(u16(n - 1)), 5);
  let crc: u32 = 0;
  for (let i = 0; i < 7; i++) {
    crc ^= load<u8>(frame + i);
    for (let j = 0; j < 8; j++) crc = (crc << 1) ^ ((crc & 128) ? 7 : 0);
  }
  store<u8>(frame, u8(crc), 7);
  const end = subframe(p, frame + 8, n);
  store<u16>(end, bswap<u16>(frameChecksum(frame, end)));
  return u32(end + 2 - dst);
}
`;

const identifier = /^[A-Za-z_$][\w$]*$/;
const token = /0x[\da-f]+|\d+|[A-Za-z_$][\w$]*/gi;
const helpers = [
  "copyCrc16", "knownCrcTable", "ordinaryFlacEncode", "fusedFlacEncode", "dispatch",
  "copyWord", "reduceWords", "updateWords", "reduce15", "appendResidue", "reduce",
  "update", "storeSwapped", "rotateSamples", "copyWords",
];
const reserved = new Set([
  ...helpers, "HAND", "usize", "bool", "u8", "u16", "u32", "u64", "i8", "i16", "i16x8", "i8x16", "v128",
  "load", "store", "bswap", "ctz", "min", "memory", "data", "fill", "size", "splat", "shuffle",
  "extract_lane_u", "or", "and", "xor", "i32x4", "i64x2", "popcnt", "isBoolean",
]);
const localNames = new Set([
  "limit", "inputEnd", "outputEnd", "tableEnd", "start", "seed", "end", "mismatch",
]);
const safe = (name: string) => identifier.test(name) && !reserved.has(name);

function bindings(source: Source): DeclarationStatement[] {
  return source.statements.flatMap(stmt => {
    if (stmt instanceof VariableStatement) return stmt.declarations;
    if (stmt instanceof DeclarationStatement) return [stmt];
    return stmt instanceof ImportStatement ? stmt.declarations ?? [] : [];
  });
}

function localBindings(fn: FunctionDeclaration, prefix?: number): string[] | undefined {
  const names = fn.signature.parameters.map(parameter => parameter.name.text);
  const statements = (fn.body as BlockStatement).statements;
  let invalid = false;
  for (const [i, stmt] of statements.entries()) walk(stmt, node => {
    if (node instanceof VariableDeclaration) {
      if (node.flags !== CommonFlags.Const && node.flags !== CommonFlags.Let) invalid = true;
      if (prefix === undefined || i < prefix) names.push(node.name.text);
    } else if (node instanceof DeclarationStatement || node instanceof ParameterNode || node instanceof TypeParameterNode) {
      invalid = true;
    }
  });
  if (invalid || !names.every(safe) || new Set(names).size !== names.length) return;
  return names;
}

function key(nodes: Node[], names: string[], external: ReadonlyMap<string, string> = new Map()): string {
  const local = new Map(names.map((name, i) => [name, `#${i}`]));
  const lookup = (name: string) => {
    const binding = external.get(name);
    return local.get(name) ?? (binding === undefined ? name : `#${binding}`);
  };
  return nodes.map(node => ASTBuilder.build(node).replace(token, lookup).replace(/\s+/g, " ").trim()).join("\n");
}

type Body = FunctionDeclaration & { body: BlockStatement };

function signature(decl: DeclarationStatement | undefined, params: string[], output: string): decl is Body {
  return decl instanceof FunctionDeclaration && decl.body instanceof BlockStatement &&
    !(decl.flags & ~CommonFlags.Export) && !decl.typeParameters?.length &&
    !decl.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Inline || decorator.args?.length) &&
    simpleType(decl.signature.returnType ?? undefined, output) &&
    decl.signature.parameters.length === params.length &&
    decl.signature.parameters.every((param, i) => !param.initializer && simpleType(param.type, params[i]));
}

function declaration(stmt: Node | undefined) {
  return stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
}

function constantBinding(stmt: Node | undefined) {
  const decl = declaration(stmt);
  return decl?.flags === CommonFlags.Const && !decl.decorators?.length ? decl : undefined;
}

function directCall(node: Node | null | undefined): string | undefined {
  return node instanceof CallExpression && node.expression instanceof IdentifierExpression && !node.typeArguments?.length
    ? node.expression.text : undefined;
}

function endContract() {
  const parser = new Parser();
  parser.parseFile(contracts, "__flacCopyContract.ts", true);
  const functions = parser.sources[0].statements.filter((stmt): stmt is Body =>
    stmt instanceof FunctionDeclaration && stmt.body instanceof BlockStatement);
  const [union, waste, crc, subframe, encode] = functions;
  const plain = new Parser();
  plain.parseFile(contracts
    .replace("if (HAND) lanes = v128.or(lanes, v);\n    else bits |= union(v);", "bits |= union(v);")
    .replace("let lanes = i16x8.splat(0), blocks = n >> 3;", "let blocks = n >> 3;")
    .replace("  if (HAND) bits = union(lanes);\n", ""), "__flacCopyPlainContract.ts", true);
  const plainWaste = plain.sources[0].statements[1] as Body;
  // Slots cannot be written as AssemblyScript identifiers. An unrelated
  // free name cannot match one of the expected bindings.
  const slots = (...names: string[]) => new Map(names.map(name => [name, name]));
  const reduction = slots("union");
  return {
    plainWaste: key(plainWaste.body.statements, localBindings(plainWaste)!, reduction),
    union: key(union.body.statements, localBindings(union)!),
    waste: key(waste.body.statements, localBindings(waste)!, reduction),
    crc: key(crc.body.statements, localBindings(crc)!, slots("crcTable", "initialized")),
    subframe: key(subframe.body.statements.slice(0, 3), localBindings(subframe, 3)!, slots("wastedBits")),
    header: key(encode.body.statements.slice(0, -3), localBindings(encode)!),
    trailing: key(encode.body.statements.slice(-2), [], slots("dst", "frame", "end", "frameChecksum")),
  };
}

let cached: ReturnType<typeof endContract> | undefined;

type Match = {
  fn: Body;
  before: number;
  roles: Map<string, string>;
  frameOffset: number;
  headerOffset: number;
  outlined: boolean;
};

// Expressions that can write a parameter after its value becomes a base address.
const assigns = new Set([
  Token.Equals, Token.Plus_Equals, Token.Minus_Equals, Token.Asterisk_Equals, Token.Slash_Equals,
  Token.Percent_Equals, Token.Asterisk_Asterisk_Equals, Token.LessThan_LessThan_Equals,
  Token.GreaterThan_GreaterThan_Equals, Token.GreaterThan_GreaterThan_GreaterThan_Equals,
  Token.Ampersand_Equals, Token.Bar_Equals, Token.Caret_Equals,
]);

function changes(fn: Body, name: string): boolean {
  let changed = false;
  const same = (node: Node) => {
    while (node instanceof ParenthesizedExpression) node = node.expression;
    return node instanceof IdentifierExpression && node.text === name;
  };
  walk(fn.body, node => {
    if (node instanceof ForOfStatement ||
        node instanceof BinaryExpression && assigns.has(node.operator) && same(node.left)) changed = true;
    if ((node instanceof UnaryPrefixExpression || node instanceof UnaryPostfixExpression) &&
        (node.operator === Token.Plus_Plus || node.operator === Token.Minus_Minus) && same(node.operand)) changed = true;
  });
  return changed;
}

function offset(expr: Node | null | undefined, base: string): number | undefined {
  if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus ||
      !(expr.left instanceof IdentifierExpression) || expr.left.text !== base ||
      !(expr.right instanceof IntegerLiteralExpression)) return;
  const value = Number(i64_to_string(expr.right.value, true));
  return Number.isSafeInteger(value) && value >= 0 && value <= 65535 ? value : undefined;
}

export function substituteCopyRoles(text: string, roles: Map<string, string>): string {
  return text.replace(token, name => roles.get(name) ?? name);
}

export function* matchFlacCopy(parser: Parser, handAlias: boolean): Iterable<{ source: Source; match: Match }> {
  // A user-defined global may rebind a builtin even in a different file.
  if (parser.sources.some(source => bindings(source).some(decl => reserved.has(decl.name.text) &&
      decl.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global)))) return;

  for (const source of parser.sources) {
    const decls = bindings(source);
    if (decls.some(decl => !safe(decl.name.text)) || new Set(decls.map(decl => decl.name.text)).size !== decls.length ||
        source.statements.some(stmt => stmt instanceof ImportStatement && stmt.namespaceName &&
          !safe(stmt.namespaceName.text))) continue;
    const scope = new Map(decls.map(decl => [decl.name.text, decl]));
    for (const fn of decls) {
      if (!signature(fn, ["usize", "u32", "usize"], "u32") || fn.body.statements.length < 4) continue;
      const names = localBindings(fn);
      if (!names) continue;
      const params = fn.signature.parameters.map(param => param.name.text);
      const [p, n, dst] = params;
      const before = fn.body.statements.length - 3;
      const [receive, write, ret] = fn.body.statements.slice(before);
      const end = constantBinding(receive);
      const call = end?.initializer;
      const subframe = directCall(call);
      if (!end || (end.type && !simpleType(end.type, "usize")) ||
          !subframe || !(call instanceof CallExpression) || call.args.length !== 3 ||
          !(call.args[0] instanceof IdentifierExpression) || call.args[0].text !== p ||
          !(call.args[2] instanceof IdentifierExpression) || call.args[2].text !== n ||
          !(call.args[1] instanceof BinaryExpression) || !(call.args[1].left instanceof IdentifierExpression) ||
          names.includes(subframe)) continue;
      const frame = call.args[1].left.text;
      const headerOffset = offset(call.args[1], frame);
      const frameBinding = fn.body.statements.slice(0, before).map(constantBinding).find(decl => decl?.name.text === frame);
      const frameOffset = offset(frameBinding?.initializer, dst);
      if (headerOffset === undefined || frameOffset === undefined ||
          frameBinding?.type && !simpleType(frameBinding!.type, "usize") ||
          [p, n, dst, frame].some(name => localNames.has(name)) || changes(fn, dst)) continue;

      const suffixNames = new Map([[dst, "dst"], [frame, "frame"], [end.name.text, "end"]]);
      const written = ASTBuilder.build(write);
      const checksum = /bswap<u16>\(([A-Za-z_$][\w$]*)\(/.exec(written)?.[1];
      if (!checksum || names.includes(checksum) || checksum === subframe) continue;
      suffixNames.set(checksum, "frameChecksum");
      cached ??= endContract();
      if (key([write, ret], [], suffixNames) !== cached.trailing) continue;

      const sub = scope.get(subframe);
      const crc = scope.get(checksum);
      if (!signature(sub, ["usize", "usize", "u32"], "usize") ||
          !signature(crc, ["usize", "usize"], "u16")) continue;
      const subLocals = localBindings(sub, 3);
      const crcLocals = localBindings(crc);
      const waste = directCall(constantBinding(sub.body.statements[0])?.initializer);
      if (!subLocals || !crcLocals || !waste || subLocals.includes(waste)) continue;
      const wasteFn = scope.get(waste);
      if (!signature(wasteFn, ["usize", "u32"], "u32")) continue;
      const wasteLocals = localBindings(wasteFn);
      if (!wasteLocals) continue;
      const unions = new Set<string>();
      walk(wasteFn.body, node => {
        const target = directCall(node);
        if (target && !reserved.has(target)) unions.add(target);
      });
      if (unions.size !== 1) continue;
      const union = [...unions][0];
      const reduce = scope.get(union);
      if (wasteLocals.includes(union) || !signature(reduce, ["v128"], "u32")) continue;
      const reduceLocals = localBindings(reduce);
      if (!reduceLocals) continue;

      const wasteKey = key(wasteFn.body.statements, wasteLocals, new Map([[union, "union"]]));
      if (key(reduce.body.statements, reduceLocals) !== cached.union ||
          (wasteKey !== cached.plainWaste && (!handAlias || wasteKey !== cached.waste)) ||
          key(sub.body.statements.slice(0, 3), subLocals, new Map([[waste, "wastedBits"]])) !== cached.subframe)
        continue;

      // Derive both bindings from the checksum, then prove the complete
      // initializer and recurrence including the polynomial and byte order.
      const init = crc.body.statements[0];
      if (!(init instanceof IfStatement)) continue;
      const initialized = /^!([A-Za-z_$][\w$]*)$/.exec(ASTBuilder.build(init.condition))?.[1];
      if (!initialized || crcLocals.includes(initialized) || names.includes(initialized)) continue;
      const flag = scope.get(initialized);
      if (!(flag instanceof VariableDeclaration) || flag.flags !== CommonFlags.Let || flag.decorators?.length ||
          (flag.type && !simpleType(flag.type, "bool")) || !flag.initializer ||
          ASTBuilder.build(flag.initializer) !== "false") continue;
      const table = /load<u16>\(([A-Za-z_$][\w$]*) \+/.exec(ASTBuilder.build(crc.body))?.[1];
      if (!table || crcLocals.includes(table) || names.includes(table)) continue;
      const storage = scope.get(table);
      if (!(storage instanceof VariableDeclaration) || storage.flags !== CommonFlags.Const ||
          storage.decorators?.length || (storage.type && !simpleType(storage.type, "usize")) ||
          !storage.initializer || ASTBuilder.build(storage.initializer) !== "memory.data(512)") continue;
      if (key(crc.body.statements, crcLocals, new Map([[table, "crcTable"], [initialized, "initialized"]])) !== cached.crc)
        continue;

      const roles = new Map([
        ["p", p], ["n", n], ["dst", dst], ["frame", frame], ["frameChecksum", checksum],
        ["crcTable", table], ["initialized", initialized],
      ]);
      if ([checksum, table, initialized].some(name => localNames.has(name))) continue;
      const outlined = !!(fn.flags & CommonFlags.Export) && frameOffset === 42 && headerOffset === 8 &&
        key(fn.body.statements.slice(0, before), names) === cached.header;
      yield { source, match: { fn, before, roles, frameOffset, headerOffset, outlined } };
      break;
    }
  }
}
