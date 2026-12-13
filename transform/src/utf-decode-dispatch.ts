import {
  BlockStatement, FunctionDeclaration, IfStatement, Parser, Source, SourceKind, Tokenizer, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";

export type UtfDecodeDispatch = "plan" | "loads" | "pack" | "table-compact" | "table-shared";

const kernels = `
@inline function __asSimdUtfPlan(mask: u32): u32 {
  // Keep the live table's index and length in the low halfword. Tag
  // fixed shapes above it so a mutated index can never select one.
  const low = mask & 0xfff;
  if (low == 0xfff) return 0x10c00;
  if ((mask & 0xffff) == 0xaaaa) return 0x21000;
  if (low == 0x924) return 0x30c00;
  const entry = <u32>load<u16>(UTF8_BIG_INDEX_PTR + (<usize>low << 1));
  return (entry & 255) < 145 ? entry : 0;
}

@inline function __asSimdUtfPairThree(input: v128, plan: u32): v128 {
  const shuffled = i8x16.swizzle(input, plan >= 0x30000 ? SHUF_3BYTE_FAST :
    v128.load(SHUF_UTF8_PTR + (<usize>(plan & 255) << 4)));
  return v128.or(v128.and(shuffled, SPLAT_7F_U32),
    v128.or(v128.and(i32x4.shr_u(shuffled, 2), i32x4.splat(0xfc0)),
      v128.and(i32x4.shr_u(shuffled, 4), i32x4.splat(0xf000))));
}

@inline function __asSimdUtfStorePlan(input: v128, plan: u32, out: usize): usize {
  if (plan == 0x10c00) {
    store_ascii_as_utf16le(input, out);
    return 24;
  }
  if (plan == 0x21000 || ((plan & 255) < 64 && plan < 0x10000)) {
    const shuffle = plan == 0x21000 ?
      u8x16(1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10, 13, 12, 15, 14) :
      v128.load(SHUF_UTF8_PTR + (<usize>(plan & 255) << 4));
    const shuffled = i8x16.swizzle(input, shuffle);
    v128.store(out, v128.or(v128.and(shuffled, SPLAT_7F_U16),
      v128.and(i16x8.shr_u(shuffled, 2), i16x8.splat(0x7c0))));
    return plan == 0x21000 ? 16 : 12;
  }
  const point = __asSimdUtfPairThree(input, plan);
  v128.store64_lane(out, i16x8.narrow_i32x4_u(point, point), 0);
  return 8;
}
`;

function pairedLoop(schedule: "plan" | "loads" | "pack"): string {
  const indexBytes = (1 << 12) * 2;
  const shuffleBytes = 209 * 16;
  const first = "v128.load(src + <usize>pos)";
  const second = "v128.load(src + <usize>pos + length0)";
  const preload = schedule === "plan" ? "" : `const input0 = ${first}; const input1 = ${second};`;
  const stores = schedule === "plan"
    ? `out += __asSimdUtfStorePlan(${first}, plan0, out);
       out += __asSimdUtfStorePlan(${second}, plan1, out);`
    : `out += __asSimdUtfStorePlan(input0, plan0, out);
       out += __asSimdUtfStorePlan(input1, plan1, out);`;
  return `
function __asSimdUtfPairGuard(): void {
  const __utfInEnd = <u64>src + <u32>len;
  const __utfLimit = <u64>memory.size() << 16;
  let __utfOutEnd = __utfLimit;
  // Keep speculative loads inside checked, disjoint ranges. Both lookup
  // tables stay live. Limit the fast stores to the first barrier in
  // front of the destination, including when dst starts inside a span.
  if (<u64>dst < __utfInEnd) __utfOutEnd = min<u64>(__utfOutEnd, src);
  if (<u64>dst < <u64>UTF8_BIG_INDEX_PTR + ${indexBytes}) __utfOutEnd = min<u64>(__utfOutEnd, UTF8_BIG_INDEX_PTR);
  if (<u64>dst < <u64>SHUF_UTF8_PTR + ${shuffleBytes}) __utfOutEnd = min<u64>(__utfOutEnd, SHUF_UTF8_PTR);
  const __utfPairsSafe = len <= 0x3fffffff && __utfInEnd <= __utfLimit;
}

function __asSimdUtfPairDispatch(): void {
  if (__utfPairsSafe) while (pos < maxStart - 16 && out >= dst && <u64>out + 64 <= __utfOutEnd) {
    const plan0 = __asSimdUtfPlan(<u32>endOfCpMask);
    const length0 = (plan0 >> 8) & 255;
    if (length0 == 0 || length0 > 16) break;
    const mask1 = endOfCpMask >> length0;
    const plan1 = __asSimdUtfPlan(<u32>mask1);
    const length1 = (plan1 >> 8) & 255;
    if (length1 == 0 || length1 > 16) break;
    ${preload}
    ${schedule === "pack" ? `
    if ((plan0 >= 0x30000 || (plan0 & 0x30000) == 0 && (plan0 & 255) >= 64) &&
        (plan1 >= 0x30000 || (plan1 & 0x30000) == 0 && (plan1 & 255) >= 64)) {
      const a = __asSimdUtfPairThree(input0, plan0);
      const b = __asSimdUtfPairThree(input1, plan1);
      v128.store(out, i16x8.narrow_i32x4_u(a, b));
      out += 16;
    } else {
      ${stores}
    }` : stores}
    pos += <i32>(length0 + length1);
    endOfCpMask = mask1 >> length1;
  }
}
`;
}

function scheduleDecodeTable(parser: Parser, owner: Source, mode: "table-compact" | "table-shared"): boolean {
  const helper = owner.statements.find(stmt =>
    stmt instanceof FunctionDeclaration && stmt.name.text === "convert_masked_utf8_to_utf16le");
  if (!(helper instanceof FunctionDeclaration) || !(helper.body instanceof BlockStatement)) return false;
  const statements = helper.body.statements;
  const first = statements[8], second = statements[9], last = statements[10];
  if (!(first instanceof IfStatement) || !(second instanceof IfStatement) || !(last instanceof IfStatement) ||
      !(first.ifTrue instanceof BlockStatement) || !(second.ifTrue instanceof BlockStatement) ||
      !(last.ifTrue instanceof BlockStatement)) return false;
  const tail = last.ifTrue.statements;
  const binding = (statement: unknown, name: string) => statement instanceof VariableStatement &&
    statement.declarations.length === 1 && statement.declarations[0].name.text === name;
  const start = tail.findIndex(stmt => binding(stmt, "composedMinus"));
  const end = tail.findIndex(stmt => binding(stmt, "surrogates"));
  const insertAt = tail.findIndex(stmt => binding(stmt, "surr0"));
  if (start < 0 || end < start || insertAt <= end ||
      ![first.ifTrue, second.ifTrue, last.ifTrue].every(arm =>
        binding(arm.statements[0], "sh") && binding(arm.statements[1], "perm"))) return false;

  const source = new Source(SourceKind.User, owner.normalizedPath, `
function __asSimdUtfCompactSurrogates(): void {
  const minus = i32x4.sub(composed, SPLAT_10000);
  const highBits = v128.and(i32x4.shr_u(minus, 10), SPLAT_3FF);
  const lowBits = v128.and(i32x4.shl(minus, 16), i32x4.splat(0x03ff0000));
  const surrogates = v128.or(v128.or(highBits, lowBits), i32x4.splat(0xdc00d800));
}

function __asSimdUtfTableGuard(): void {
  if (idx >= 209) return 0;
}
`);
  const tokenizer = new Tokenizer(source);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const compact = parser.parseTopLevelStatement(tokenizer);
    const guard = parser.parseTopLevelStatement(tokenizer);
    if (!(compact instanceof FunctionDeclaration) || !(compact.body instanceof BlockStatement) ||
        !(guard instanceof FunctionDeclaration) || !(guard.body instanceof BlockStatement)) return false;
    // Compute surrogate pairs only after the existing BMP return. Their
    // payload bits and fixed tags do not overlap, so OR replaces the adds.
    tail.splice(insertAt, 0, ...compact.body.statements);
    tail.splice(start, end - start + 1);
    if (mode === "table-shared") {
      const shuffle = first.ifTrue.statements.splice(0, 2);
      second.ifTrue.statements.splice(0, 2);
      tail.splice(0, 2);
      // Reject the sentinel before reading a shuffle row, as before.
      statements.splice(8, 4, ...guard.body.statements, ...shuffle, first, second, ...tail);
    }
    return true;
  } finally {
    parser.currentSource = previous;
  }
}

/** Called only after the decoder and both live lookup tables are recognized. */
export function scheduleUtfDecodeDispatch(parser: Parser, owner: Source, schedule: UtfDecodeDispatch): boolean {
  if (schedule === "table-compact" || schedule === "table-shared")
    return scheduleDecodeTable(parser, owner, schedule);
  const decoder = owner.statements.find(stmt =>
    stmt instanceof FunctionDeclaration && stmt.name.text === "utf8_to_utf16le");
  if (!(decoder instanceof FunctionDeclaration) || !(decoder.body instanceof BlockStatement)) return false;
  const outer = decoder.body.statements.find(stmt => stmt instanceof WhileStatement);
  if (!(outer instanceof WhileStatement) || !(outer.body instanceof BlockStatement)) return false;
  const inner = outer.body.statements.at(-1);
  if (!(inner instanceof WhileStatement)) return false;

  const source = new Source(SourceKind.User, owner.normalizedPath, kernels + pairedLoop(schedule));
  const tokenizer = new Tokenizer(source);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const nodes: FunctionDeclaration[] = [];
    for (let i = 0; i < 5; i++) {
      const node = parser.parseTopLevelStatement(tokenizer);
      if (!(node instanceof FunctionDeclaration)) return false;
      nodes.push(node);
    }
    const guard = nodes[3], dispatch = nodes[4];
    if (!(guard.body instanceof BlockStatement) || !(dispatch.body instanceof BlockStatement)) return false;
    owner.statements.push(...nodes.slice(0, 3));
    decoder.body.statements.splice(decoder.body.statements.indexOf(outer), 0, ...guard.body.statements);
    outer.body.statements.splice(outer.body.statements.length - 1, 0, ...dispatch.body.statements);
    return true;
  } finally {
    parser.currentSource = previous;
  }
}
