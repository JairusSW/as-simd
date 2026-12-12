import {
  BlockStatement, FunctionDeclaration, ImportStatement, Parser, Source,
  SourceKind, Statement, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";
import { matchingChainSafeSources } from "./chainsafe-source.js";
import { chacha20Digest, chacha20Schedule, chachaRotateHelpers } from "./chacha20-stream.js";
import { poly1305Digest, poly1305Schedule } from "./poly1305-words.js";

const aeadDigest = "61ce831bd2006e96505954fe2211fc1b153eff3f774cff303fdee6effd609083";
export type OpenSchedule = "serial" | "interleave" | "interleave-tail";

function findFunction(source: Source, name: string): FunctionDeclaration | undefined {
  return source.statements.find((node): node is FunctionDeclaration =>
    node instanceof FunctionDeclaration && node.name.text === name);
}

function importedPath(source: Source, name: string): string | undefined {
  return source.statements.find((node): node is ImportStatement =>
    node instanceof ImportStatement && node.path.value === name)?.internalPath;
}

function parse(parser: Parser, source: Source, code: readonly string[]): Statement[] | undefined {
  const tokens = new Tokenizer(new Source(SourceKind.User, source.normalizedPath, code.join("\n")));
  const previous = parser.currentSource;
  try {
    parser.currentSource = source;
    const statements = code.map(() => parser.parseTopLevelStatement(tokens));
    if (statements.every(statement => statement !== null)) return statements;
    return undefined;
  } finally {
    parser.currentSource = previous;
  }
}

/** Alternate independent arithmetic while retaining the order of each recurrence. */
function mix(vector: string[], scalar: string[]): string[] {
  return scalar.flatMap((line, i) => {
    const first = Math.floor(i * vector.length / scalar.length);
    const end = Math.floor((i + 1) * vector.length / scalar.length);
    return [...vector.slice(first, end), line];
  });
}

function openKernel(
  chacha: NonNullable<ReturnType<typeof chacha20Schedule>>,
  mode: OpenSchedule,
  factorWrap: boolean,
): string {
  const auth = poly1305Schedule(factorWrap);
  const withTail = mode === "interleave-tail";
  const [columns, diagonals] = chacha.rounds;
  const cipher = mode === "serial" ? [...columns, ...diagonals] : [
    ...mix(columns, auth.step),
    ...diagonals,
    // Ten mandatory steps plus six extra steps cover the sixteen
    // authenticated blocks in each four-block cipher group.
    "if (round < 6) {", ...auth.step, "}",
  ];
  const remainder = mode === "serial" ? ["for (let block = 0; block < 16; ++block) {", ...auth.step, "}"] : [];
  return [
    "export function __asSimdChaChaPolyOpen(ciphertext: usize, length: u32, inBuf: usize, outBuf: usize, key: usize, input: usize): bool {",
    `if (_finished || _fin || _leftover != 0 || length < 256 || length > u32(DATA_CHUNK_LENGTH)${withTail ? "" : " || (length & 255) != 0"}) return false;`,
    "const start = load<u32>(input);",
    `if (u64(start) + (${withTail ? "(length + 63)" : "length"} >> 6) > 0xffffffff) return false;`,
    ...(withTail ? ["const full = length & ~u32(255);"] : []),
    // Both input buffers are exported. Keep the original full copies.
    "memory.copy(poly1305InputPtr, ciphertext, length);",
    "memory.copy(inBuf, ciphertext, length);",
    "let ptr = poly1305InputPtr;",
    "const high: u64 = 1 << 24;",
    ...auth.load,
    `for (let offset: u32 = 0; offset < ${withTail ? "full" : "length"}; offset += 256) {`,
    "const out = outBuf + offset;",
    "const payload = inBuf + offset;",
    "const counter = <i32>(start + (offset >> 6));",
    ...chacha.load,
    "for (let round = 0; round < 10; ++round) {",
    ...cipher,
    "}",
    ...remainder,
    ...chacha.save,
    "}",
    ...(withTail ? [
      // Keep the accumulator packed for the remaining complete MAC blocks.
      "const end = poly1305InputPtr + (length & ~u32(15));",
      "while (ptr < end) {", ...auth.step, "}",
    ] : []),
    ...auth.save,
    ...(withTail ? ["if ((length & 15) != 0) update(ptr, length & 15);"] : []),
    `store<u32>(input, start + (${withTail ? "full" : "length"} >> 6));`,
    "return true;",
    "}",
  ].join("\n");
}

const tailCipher = `
export function __asSimdChaChaOpenTail(length: u32): void {
  const full = length & ~u32(255);
  doStreamXORUpdate(chacha20InputPtr + full, length - full, chacha20KeyPtr,
    chacha20CounterPtr, chacha20OutputPtr + full);
}
`;

function openWrapper(withTail: boolean): string {
  return `
function __asSimdChaChaPolyDispatch(): void {
  if (__asSimdChaChaPolyOpen(ciphertext, length, chacha20InputPtr, chacha20OutputPtr,
      chacha20KeyPtr, chacha20CounterPtr)) {
    ${withTail ? "__asSimdChaChaOpenTail(length)" : "chacha20StreamXORUpdate(0)"};
    return;
  }
}
`;
}

/** Read the original sources first; install after the standalone rewrites. */
export function prepareChaChaPolyOpen(parser: Parser, mode: OpenSchedule, factorWrap: boolean): () => number {
  const ciphers = new Map([...matchingChainSafeSources(parser, "chacha20", chacha20Digest)].map(
    source => [source.internalPath, source]));
  const authenticators = new Map([...matchingChainSafeSources(parser, "poly1305", poly1305Digest)].map(
    source => [source.internalPath, source]));
  const installed = new Set<Source>();
  const edits: (() => void)[] = [];
  const withTail = mode === "interleave-tail";
  for (const source of matchingChainSafeSources(parser, "chacha20poly1305", aeadDigest)) {
    const cipher = ciphers.get(importedPath(source, "./chacha20") ?? "");
    const poly = authenticators.get(importedPath(source, "./poly1305") ?? "");
    if (!cipher || !poly || installed.has(poly)) continue;
    const core = findFunction(cipher, "core"), open = findFunction(source, "doOpenUpdate");
    if (!(core?.body instanceof BlockStatement) || !(open?.body instanceof BlockStatement)) continue;
    const plan = chacha20Schedule(core.body);
    if (!plan) continue;

    const kernel = parse(parser, poly, [
      'import { load32 } from "./util";',
      openKernel(plan, mode, factorWrap),
      ...chachaRotateHelpers(),
    ]);
    const wrapper = parse(parser, source, [
      'import { __asSimdChaChaPolyOpen } from "./poly1305";',
      ...(withTail ? ['import { __asSimdChaChaOpenTail } from "./chacha20";'] : []),
      openWrapper(withTail),
    ]);
    const cleanup = withTail ? parse(parser, cipher, [tailCipher]) : [];
    const entry = wrapper?.at(-1);
    if (!kernel || !cleanup || !wrapper || !(entry instanceof FunctionDeclaration) ||
        !(entry.body instanceof BlockStatement)) continue;
    const target = open.body;
    const prefix = entry.body.statements;
    edits.push(() => {
      cipher.statements.push(...cleanup);
      poly.statements.push(...kernel);
      source.statements.push(...wrapper.slice(0, -1));
      target.statements.unshift(...prefix);
    });
    installed.add(poly);
  }
  return () => {
    for (const edit of edits) edit();
    return edits.length;
  };
}
