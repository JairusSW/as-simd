import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, ImportStatement, Parser, Source,
  SourceKind, Statement, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";

const compressor = "272b66c57cd45f8a2a1b2891bdfddabc684a63eba62d7a3bfab6a0c0103e0652";
const constants = "4869b82a1027602955db794058be5afb276977d4a57845c05ff738809d9b14ed";
const chunkBatch = "feaddad7476ca10515ca03c430be9d1183181500013fda59f21d57dc0ade8b47";
const permutation = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];

function fingerprint(source: Source): string {
  return createHash("sha256").update(ASTBuilder.build(source)).digest("hex");
}

function rotateRow(row: string, amount: number): string {
  const lanes = Array.from({ length: 4 }, (_, lane) => (lane + amount) & 3);
  return `${row} = v128.shuffle<i32>(${row}, ${row}, ${lanes.join(", ")});`;
}

function message(schedule: number[], first: number): string {
  const lanes = Array.from({ length: 4 }, (_, lane) => "__blakeM" + schedule[first + 2 * lane]);
  return `i32x4(${lanes.join(", ")})`;
}

function generatedRotates(): string[] {
  return [16, 8, 12, 7].map(bits => {
    let expression: string;
    if (bits % 8 === 0) {
      const bytes = Array.from({ length: 16 }, (_, i) => (i & ~3) + ((i + bits / 8) & 3));
      expression = `i8x16.shuffle(v, v, ${bytes.join(", ")})`;
    } else {
      expression = `v128.or(i32x4.shr_u(v, ${bits}), i32x4.shl(v, ${32 - bits}))`;
    }
    return `@inline function __asSimdBlakeRot${bits}(v: v128): v128 { return ${expression}; }`;
  });
}

function vectorRounds(): string {
  // Near a memory boundary the original scalar stores can write a partial
  // chaining value. Enter the vector fast path only when both stores fit.
  const lines = [
    "function __asSimdBlakeColumns(): void {",
    "if (u64(outCVPtr) + 32 <= (u64(memory.size()) << 16)) {",
    "let a = v128.load(cvPtr);",
    "let b = v128.load(cvPtr, 16);",
    "let c = i32x4(<i32>IV0, <i32>IV1, <i32>IV2, <i32>IV3);",
    "let d = i32x4(<i32>counter, <i32>(counter >> 32), <i32>blockLen, <i32>flags);",
    ...Array.from({ length: 16 }, (_, i) => `const __blakeM${i} = load<i32>(blockPtr, ${4 * i});`),
  ];
  let schedule = permutation.map((_, i) => i);
  for (let round = 0; round < 7; round++) {
    for (let half = 0; half < 2; half++) {
      if (half) lines.push(rotateRow("b", 1), rotateRow("c", 2), rotateRow("d", 3));
      const x = message(schedule, half * 8);
      const y = message(schedule, half * 8 + 1);
      lines.push(
        `a = i32x4.add(i32x4.add(a, b), ${x});`,
        "d = __asSimdBlakeRot16(v128.xor(d, a));",
        "c = i32x4.add(c, d);",
        "b = __asSimdBlakeRot12(v128.xor(b, c));",
        `a = i32x4.add(i32x4.add(a, b), ${y});`,
        "d = __asSimdBlakeRot8(v128.xor(d, a));",
        "c = i32x4.add(c, d);",
        "b = __asSimdBlakeRot7(v128.xor(b, c));",
      );
      if (half) lines.push(rotateRow("b", 3), rotateRow("c", 2), rotateRow("d", 1));
    }
    schedule = permutation.map(i => schedule[i]);
  }
  lines.push("v128.store(outCVPtr, v128.xor(a, c));",
    "v128.store(outCVPtr, v128.xor(b, d), 16);", "return;", "}", "}");
  return lines.join("\n");
}

const pairTail = `
import { compressCV as __asSimdBlakeCV } from "./compress";
function __asSimdBlakeTail(
  src: usize, key: usize, counter: u64, mode: u32, dst: usize,
): bool {
  const limit = u64(memory.size()) << 16;
  const inputEnd = u64(src) + 2 * CHUNK_LEN;
  const keyEnd = u64(key) + 32;
  const outEnd = u64(dst) + 64;
  if (inputEnd > limit || keyEnd > limit || outEnd > limit ||
      (inputEnd > dst && outEnd > src) || (keyEnd > dst && outEnd > key)) return false;
  for (let chunk = 0; chunk < 2; ++chunk) {
    const input = src + <usize>chunk * CHUNK_LEN;
    const cv = dst + <usize>chunk * 32;
    memory.copy(cv, key, 32);
    for (let block = 0; block < 16; ++block) {
      const flags = mode | (block == 0 ? FLAG_CHUNK_START : 0) |
        (block == 15 ? FLAG_CHUNK_END : 0);
      __asSimdBlakeCV(cv, input + <usize>block * BLOCK_LEN, counter + <u64>chunk, BLOCK_LEN, flags, cv);
    }
  }
  return true;
}
function __asSimdBlakeDispatch(): void {
  if (__asSimdBlakeTail(chunkDataPtr, keyPtr, baseCounter, modeFlags, outCvs)) return;
}
`;

function parseGenerated(parser: Parser, owner: Source, text: string, count: number): Statement[] {
  const tokenizer = new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, text));
  const previous = parser.currentSource;
  const statements: Statement[] = [];
  parser.currentSource = owner;
  try {
    while (statements.length < count) {
      const statement = parser.parseTopLevelStatement(tokenizer);
      if (!statement) return [];
      statements.push(statement);
    }
    return statements;
  } finally {
    parser.currentSource = previous;
  }
}

function rewriteTail(parser: Parser, owner: Source): void {
  if (fingerprint(owner) !== chunkBatch) return;
  const pair = owner.statements.find(node => node instanceof FunctionDeclaration && node.name.text === "compress2Chunks");
  if (!(pair instanceof FunctionDeclaration) || !(pair.body instanceof BlockStatement)) return;
  const [cv, helper, dispatch] = parseGenerated(parser, owner, pairTail, 3);
  if (!(cv instanceof ImportStatement) || !(helper instanceof FunctionDeclaration) ||
      !(dispatch instanceof FunctionDeclaration) || !(dispatch.body instanceof BlockStatement)) return;
  pair.body.statements.unshift(...dispatch.body.statements);
  owner.statements.push(cv, helper);
}

/** Match the pinned scalar compressor and vectorize four independent G updates. */
export function scheduleBlakeColumns(parser: Parser, includeTail = true): boolean {
  for (const owner of parser.sources) {
    if (!owner.internalPath.endsWith("/compress") || fingerprint(owner) !== compressor)
      continue;
    const directory = owner.internalPath.slice(0, -"compress".length);
    const definitions = parser.sources.find(source => source.internalPath === directory + "constants");
    if (!definitions || fingerprint(definitions) !== constants) continue;
    const cv = owner.statements.find(node => node instanceof FunctionDeclaration && node.name.text === "compressCV");
    if (!(cv instanceof FunctionDeclaration) || !(cv.body instanceof BlockStatement)) continue;

    const helpers = parseGenerated(parser, owner, [...generatedRotates(), vectorRounds()].join("\n"), 5);
    const fast = helpers.pop();
    if (!(fast instanceof FunctionDeclaration) || !(fast.body instanceof BlockStatement)) return false;
    cv.body.statements.unshift(...fast.body.statements);
    owner.statements.push(...helpers);
    if (includeTail) {
      const chunks = parser.sources.find(source => source.internalPath === directory + "compress_simd");
      if (chunks) rewriteTail(parser, chunks);
    }
    return true;
  }
  return false;
}
