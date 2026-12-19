import {
  BlockStatement, FunctionDeclaration, ImportStatement, Parser, Source,
  SourceKind, Statement, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";
import { matchingChainSafeSources } from "./chainsafe-source.js";
import { chacha20Digest, chacha20Schedule, chachaRotateHelpers } from "./chacha20-stream.js";
import { poly1305Digest, poly1305Schedule } from "./poly1305-words.js";

const aeadDigest = "61ce831bd2006e96505954fe2211fc1b153eff3f774cff303fdee6effd609083";
export type OpenSchedule = "serial" | "serial-tail" | "interleave" | "interleave-tail";
export type SealSchedule = "serial" | "interleave";
export type AeadDispatch = "inner" | "guard" | "copy";
export type AeadGroups = "legacy" | "split" | "pair" | "row2";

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

function groupSchedule(
  chacha: NonNullable<ReturnType<typeof chacha20Schedule>>,
  auth: ReturnType<typeof poly1305Schedule>,
  serial: boolean,
  groups: AeadGroups,
): string[] {
  const [columns, diagonals] = chacha.rounds;
  const { step, pairStep } = auth;
  const round = (count: number, body: string[]) =>
    [`for (let round = 0; round < ${count}; ++round) {`, ...body, "}"];
  let work: string[];
  if (serial) {
    work = [...round(10, [...columns, ...diagonals]), `for (let block = 0; block < ${chacha.bytes / 16}; ++block) {`, ...step, "}"];
  } else if (groups === "row2") {
    work = [...round(8, mix([...columns, ...diagonals], step)), ...round(2, [...columns, ...diagonals])];
  } else if (groups === "split") {
    // Six rounds consume two MAC blocks apiece. Four more consume one
    // each, with both chains interleaved in the dual-step round.
    work = [...round(6, [...mix(columns, step), "{", ...mix(diagonals, step), "}"]),
      ...round(4, [...mix(columns, step), ...diagonals])];
  } else if (groups === "pair") {
    work = [...round(8, mix([...columns, ...diagonals], pairStep)), ...round(2, [...columns, ...diagonals])];
  } else {
    work = round(10, [
      ...mix(columns, step),
      ...diagonals,
      // Ten mandatory steps plus six extra steps cover the sixteen
      // authenticated blocks in each four-block cipher group.
      "if (round < 6) {", ...step, "}",
    ]);
  }
  return [
    "const out = outBuf + offset;",
    "const payload = inBuf + offset;",
    "const counter = <i32>(start + (offset >> 6));",
    ...chacha.load,
    ...work,
    ...chacha.save,
  ];
}

function openKernel(
  chacha: NonNullable<ReturnType<typeof chacha20Schedule>>,
  mode: OpenSchedule,
  factorWrap: boolean,
  groups: AeadGroups,
): string {
  const serial = mode === "serial" || mode === "serial-tail";
  const auth = poly1305Schedule(factorWrap, !serial && groups === "pair");
  const withTail = mode === "interleave-tail" || mode === "serial-tail";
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
    `for (let offset: u32 = 0; offset < ${withTail ? "full" : "length"}; offset += ${chacha.bytes}) {`,
    ...groupSchedule(chacha, auth, serial, groups),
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

function sealKernel(
  chacha: NonNullable<ReturnType<typeof chacha20Schedule>>,
  mode: SealSchedule,
  factorWrap: boolean,
  groups: AeadGroups,
): string {
  const auth = poly1305Schedule(factorWrap, mode !== "serial" && groups === "pair");
  return [
    "export function __asSimdChaChaPolySeal(plaintext: usize, length: u32, inBuf: usize, outBuf: usize, key: usize, input: usize): bool {",
    "if (_finished || _fin || _leftover != 0 || length < 512 || length > u32(DATA_CHUNK_LENGTH)) return false;",
    "const start = load<u32>(input);",
    "if (u64(start) + ((length + 63) >> 6) > 0xffffffff) return false;",
    "const full = length & ~u32(255);",
    "memory.copy(inBuf, plaintext, length);",
    // Materialize the first ciphertext group and the suffix before the
    // steady-state loop. Every next group authenticates its predecessor.
    "chacha20StreamXORUpdate(256);",
    "store<u32>(input, start + (full >> 6));",
    "if (full != length) __asSimdChaChaOpenTail(length);",
    "let ptr = outBuf;",
    "const high: u64 = 1 << 24;",
    ...auth.load,
    `for (let offset: u32 = 256; offset < full; offset += ${chacha.bytes}) {`,
    ...groupSchedule(chacha, auth, mode === "serial", groups),
    "}",
    "const end = outBuf + (length & ~u32(15));",
    "while (ptr < end) {", ...auth.step, "}",
    ...auth.save,
    "if ((length & 15) != 0) update(ptr, length & 15);",
    // Preserve the upstream exported authentication staging buffer.
    "memory.copy(poly1305InputPtr, outBuf, length);",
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

function openWrapper(withTail: boolean, dispatch: AeadDispatch): string {
  const guard = dispatch === "inner" ? "" : "length >= 256 && ";
  const copy = dispatch === "copy" ? `
  if (length <= u32(DATA_CHUNK_LENGTH)) {
    memory.copy(poly1305InputPtr, ciphertext, length);
    memory.copy(chacha20InputPtr, ciphertext, length);
    poly1305Update(length);
    chacha20StreamXORUpdate(length);
    return;
  }
` : "";
  return `
function __asSimdChaChaPolyDispatch(): void {
  if (${guard}__asSimdChaChaPolyOpen(ciphertext, length, chacha20InputPtr, chacha20OutputPtr,
      chacha20KeyPtr, chacha20CounterPtr)) {
    ${withTail ? "__asSimdChaChaOpenTail(length)" : "chacha20StreamXORUpdate(0)"};
    return;
  }${copy}
}
`;
}

function sealWrapper(dispatch: AeadDispatch): string {
  const guard = dispatch === "inner" ? "" : "length >= 512 && ";
  const copy = dispatch === "copy" ? `
  if (length <= u32(DATA_CHUNK_LENGTH)) {
    memory.copy(chacha20InputPtr, plaintext, length);
    chacha20StreamXORUpdate(length);
    memory.copy(poly1305InputPtr, chacha20OutputPtr, length);
    poly1305Update(length);
    return;
  }
` : "";
  return `
function __asSimdChaChaPolySealDispatch(): void {
  if (${guard}__asSimdChaChaPolySeal(plaintext, length, chacha20InputPtr, chacha20OutputPtr,
      chacha20KeyPtr, chacha20CounterPtr)) return;${copy}
}
`;
}

/** Read the original sources first; install after the standalone rewrites. */
export function prepareChaChaPoly(
  parser: Parser,
  openMode: OpenSchedule | undefined,
  sealMode: SealSchedule | undefined,
  factorWrap: boolean,
  dispatch: AeadDispatch = "inner",
  groups: AeadGroups = "legacy",
): () => number {
  const ciphers = new Map([...matchingChainSafeSources(parser, "chacha20", chacha20Digest)].map(
    source => [source.internalPath, source]));
  const authenticators = new Map([...matchingChainSafeSources(parser, "poly1305", poly1305Digest)].map(
    source => [source.internalPath, source]));
  const installed = new Set<Source>();
  const edits: (() => void)[] = [];
  const withTail = openMode === "interleave-tail" || openMode === "serial-tail";
  for (const source of matchingChainSafeSources(parser, undefined, aeadDigest, "doOpenUpdate")) {
    const cipher = ciphers.get(importedPath(source, "./chacha20") ?? "");
    const poly = authenticators.get(importedPath(source, "./poly1305") ?? "");
    if (!cipher || !poly || installed.has(poly)) continue;
    const core = findFunction(cipher, "core");
    const open = findFunction(source, "doOpenUpdate")?.body, seal = findFunction(source, "doSealUpdate")?.body;
    if (!(core?.body instanceof BlockStatement) || !(open instanceof BlockStatement) || !(seal instanceof BlockStatement)) continue;
    const plan = chacha20Schedule(core.body, groups === "row2");
    if (!plan) continue;

    const kernel = parse(parser, poly, [
      'import { load32 } from "./util";',
      ...(openMode ? [openKernel(plan, openMode, factorWrap, groups)] : []),
      ...(sealMode ? [
        'import { chacha20StreamXORUpdate, __asSimdChaChaOpenTail } from "./chacha20";',
        sealKernel(plan, sealMode, factorWrap, groups),
      ] : []),
      ...chachaRotateHelpers(),
    ]);
    const openDispatch = openMode ? parse(parser, source, [
      'import { __asSimdChaChaPolyOpen } from "./poly1305";',
      ...(withTail ? ['import { __asSimdChaChaOpenTail } from "./chacha20";'] : []),
      openWrapper(withTail, dispatch),
    ]) : [];
    const sealDispatch = sealMode ? parse(parser, source, [
      'import { __asSimdChaChaPolySeal } from "./poly1305";',
      sealWrapper(dispatch),
    ]) : [];
    const cleanup = withTail || sealMode ? parse(parser, cipher, [tailCipher]) : [];
    if (!kernel || !cleanup || !openDispatch || !sealDispatch) continue;
    const wrappers = [[open, openDispatch], [seal, sealDispatch]] as const;
    const entries = wrappers.flatMap(([target, wrapper]) => {
      const entry = wrapper.at(-1);
      if (!(entry instanceof FunctionDeclaration) || !(entry.body instanceof BlockStatement)) return [];
      return [{ target, imports: wrapper.slice(0, -1), prefix: entry.body.statements }];
    });
    if (entries.length !== Number(!!openMode) + Number(!!sealMode)) continue;
    edits.push(() => {
      cipher.statements.push(...cleanup);
      poly.statements.push(...kernel);
      for (const { target, imports, prefix } of entries) {
        source.statements.push(...imports);
        target.statements.unshift(...prefix);
      }
    });
    installed.add(poly);
  }
  return () => {
    for (const edit of edits) edit();
    return edits.length;
  };
}
