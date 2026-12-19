import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, ImportStatement, Parser, Source,
  SourceKind, Statement, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";
import { arxColumns, type Columns } from "./arx-columns.js";

const compressor = "272b66c57cd45f8a2a1b2891bdfddabc684a63eba62d7a3bfab6a0c0103e0652";
const constants = "4869b82a1027602955db794058be5afb276977d4a57845c05ff738809d9b14ed";
const chunkBatch = "feaddad7476ca10515ca03c430be9d1183181500013fda59f21d57dc0ade8b47";
const scratchHasher = "4277201df9634e68d23e7fa83874dadd2a74a8226bfa5bfca93e200df3965593";
const permutation = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];

function fingerprint(source: Source): string {
  // ASTBuilder cannot serialize every otherwise compilable AssemblyScript
  // expression. An unrecognized source must leave the optimizer unchanged.
  try {
    return createHash("sha256").update(ASTBuilder.build(source)).digest("hex");
  } catch {
    return "";
  }
}

function importedPinned(parser: Parser, owner: Source, specifier: string, digest: string): boolean {
  const imported = owner.statements.find(node =>
    node instanceof ImportStatement && node.path.value === specifier) as ImportStatement | undefined;
  const dependency = parser.sources.find(source => source.internalPath === imported?.internalPath);
  return !!dependency && fingerprint(dependency) === digest;
}

function rotateRow(row: string, amount: number): string {
  const lanes = Array.from({ length: 4 }, (_, lane) => (lane + amount) & 3);
  return `${row} = v128.shuffle<i32>(${row}, ${row}, ${lanes.join(", ")});`;
}

function message(schedule: number[], first: number): string {
  const lanes = Array.from({ length: 4 }, (_, lane) => "__blakeM" + schedule[first + 2 * lane]);
  return `i32x4(${lanes.join(", ")})`;
}

function generatedRotates(distances = [16, 8, 12, 7]): string[] {
  return distances.map(bits => {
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

function vectorG(a: string, b: string, c: string, d: string, x: string, y: string,
                 rotate = (bits: number) => `__asSimdBlakeRot${bits}`,
                 turns = [16, 12, 8, 7]): string[] {
  return [
    `${a} = i32x4.add(i32x4.add(${a}, ${b}), ${x});`,
    `${d} = ${rotate(turns[0])}(v128.xor(${d}, ${a}));`,
    `${c} = i32x4.add(${c}, ${d});`,
    `${b} = ${rotate(turns[1])}(v128.xor(${b}, ${c}));`,
    `${a} = i32x4.add(i32x4.add(${a}, ${b}), ${y});`,
    `${d} = ${rotate(turns[2])}(v128.xor(${d}, ${a}));`,
    `${c} = i32x4.add(${c}, ${d});`,
    `${b} = ${rotate(turns[3])}(v128.xor(${b}, ${c}));`,
  ];
}

type PairTail = "prefix" | "suffix";
export type BlakeParents = "pair" | "columns";
export type BlakeRemainder = "scalar" | "mixed" | "full-mixed" | "two-scalar";

function pairedColumns(tail?: PairTail, parent = false): string {
  const groups = [0, 1];
  const rows = ["a", "b", "c", "d"];
  const lines = tail ? [
    "function __asSimdBlakePairedTail(chunkDataPtr: usize, short: usize): void {",
    "const final = (short - 1) / BLOCK_LEN;",
    "const tailBytes = short - final * BLOCK_LEN;",
    "const tailStart = chunkDataPtr + CHUNK_LEN;",
    "let last = tailStart + final * BLOCK_LEN;",
    "if (tailBytes < BLOCK_LEN) {",
    "  memory.fill(BLOCK_BUF_V, 0, BLOCK_LEN);",
    "  memory.copy(BLOCK_BUF_V, last, tailBytes);",
    "  last = BLOCK_BUF_V;",
    "}",
    "const outCvs = SIMD_OUT_V;",
    tail === "prefix" ? "let keyPtr = IV_PTR;" : "const keyPtr = IV_PTR;",
    tail === "prefix" ? "const first: usize = 15 - final;" : "const first: usize = 0;",
  ] : [parent ? "function __asSimdBlakeParentPair(src: usize, outCvs: usize): void {" :
    "function __asSimdBlakePairedColumns(): void {"];
  if (tail === "prefix") lines.push(
    "for (let block: usize = 0; block < first; ++block) {",
    "  compressCV(keyPtr, chunkDataPtr + block * BLOCK_LEN, 0, BLOCK_LEN, block == 0 ? FLAG_CHUNK_START : 0, outCvs);",
    "  keyPtr = outCvs;",
    "}",
  );
  const keyPtr = parent ? "IV_PTR" : "keyPtr";
  lines.push(
    `const keyA = v128.load(${keyPtr});`,
    `const keyB = v128.load(${keyPtr}, 16);`,
  );
  // The prefix schedule delays the right chunk so both chunks finish
  // together. Its right CV still starts from the unkeyed IV.
  if (tail === "prefix") lines.push(
    "const rightA = i32x4(<i32>IV0, <i32>IV1, <i32>IV2, <i32>IV3);",
    "const rightB = i32x4(<i32>IV4, <i32>IV5, <i32>IV6, <i32>IV7);",
  );
  for (const [i, row] of ["a", "b"].entries()) {
    const key = i ? "keyB" : "keyA";
    const right = tail === "prefix" ? (i ? "rightB" : "rightA") : key;
    const indices = tail === "prefix" ? 4 : 0;
    for (const g of groups) {
      lines.push(`let ${row}${g} = i32x4.shuffle(${key}, ${right}, ${g}, ${g + indices}, ${g + 2}, ${g + 2 + indices});`);
    }
  }
  lines.push(
    "const iv0 = i32x4(<i32>IV0, <i32>IV0, <i32>IV2, <i32>IV2);",
    "const iv1 = i32x4(<i32>IV1, <i32>IV1, <i32>IV3, <i32>IV3);",
  );
  if (tail) lines.push(
    "for (let block: usize = 0; block <= final; ++block) {",
    "const leftBlock = block + first;",
    "const src = chunkDataPtr + leftBlock * BLOCK_LEN;",
    "const finish = block == final;",
    "const src2 = finish ? last : tailStart + block * BLOCK_LEN;",
    "let c0 = iv0, c1 = iv1;",
    "let d0 = i32x4(0, 1, BLOCK_LEN, finish ? <i32>tailBytes : BLOCK_LEN);",
    "const leftFlags = (leftBlock == 0 ? FLAG_CHUNK_START : 0) | (leftBlock == 15 ? FLAG_CHUNK_END : 0);",
    "const rightFlags = (block == 0 ? FLAG_CHUNK_START : 0) | (finish ? FLAG_CHUNK_END : 0);",
    "let d1 = i32x4(0, 0, <i32>leftFlags, <i32>rightFlags);",
  );
  else if (parent) lines.push(
    "const src2 = src + BLOCK_LEN;",
    "let c0 = iv0, c1 = iv1;",
    "let d0 = i32x4(0, 0, BLOCK_LEN, BLOCK_LEN);",
    "let d1 = i32x4(0, 0, FLAG_PARENT, FLAG_PARENT);",
  );
  else lines.push(
    "const nextCounter = baseCounter + 1;",
    "const counterAndLength = i32x4(<i32>baseCounter, <i32>nextCounter, BLOCK_LEN, BLOCK_LEN);",
    "const hi0 = <i32>(baseCounter >> 32), hi1 = <i32>(nextCounter >> 32);",
    "for (let block: usize = 0; block < 16; ++block) {",
    "const src = chunkDataPtr + block * BLOCK_LEN;",
    "const src2 = src + CHUNK_LEN;",
    "let c0 = iv0, c1 = iv1;",
    "let d0 = counterAndLength;",
    "const flags = modeFlags | (block == 0 ? FLAG_CHUNK_START : 0) | (block == 15 ? FLAG_CHUNK_END : 0);",
    "let d1 = i32x4(hi0, hi1, <i32>flags, <i32>flags);",
  );
  for (let vec = 0; vec < 4; ++vec) {
    lines.push(`const left${vec} = v128.load(src, ${vec * 16});`,
      `const right${vec} = v128.load(src2, ${vec * 16});`);
    for (const g of groups) {
      const lane = 2 * g;
      lines.push(`const m${vec * 2 + g} = i32x4.shuffle(left${vec}, right${vec},
        ${lane}, ${lane + 4}, ${lane + 1}, ${lane + 5});`);
    }
  }

  // Each vector covers the same two columns in two chunks. Pairing opposite
  // columns keeps every rotated row in a single vector, up to a half swap.
  const packedMessage = (first: number, second: number) => {
    if ((first & 1) === 0 && second === first + 1) return `m${first >> 1}`;
    return `i64x2.shuffle(m${first >> 1}, m${second >> 1}, ${first & 1}, ${2 + (second & 1)})`;
  };
  const swap = (name: string) => `${name} = i64x2.shuffle(${name}, ${name}, 1, 0);`;
  let schedule = permutation.map((_, i) => i);
  for (let round = 0; round < 7; round++) {
    for (const half of groups) {
      const rounds = groups.map(g => {
        const columns = rows.map((_, row) => (g + half * row) & 3);
        const names = rows.map((row, i) => row + (columns[i] & 1));
        const [a, b, c, d] = names;
        const flips = names.filter((_, i) => columns[i] >= 2).map(swap);
        const start = half * 8 + 2 * g;
        const x = packedMessage(schedule[start], schedule[start + 4]);
        const y = packedMessage(schedule[start + 1], schedule[start + 5]);
        return { flips, work: vectorG(a, b, c, d, x, y, tail || parent ? undefined : bits => `rot${bits}v`) };
      });
      lines.push(...rounds.flatMap(plan => plan.flips));
      for (let i = 0; i < rounds[0].work.length; i++)
        for (const plan of rounds) lines.push(plan.work[i]);
      lines.push(...rounds.flatMap(plan => plan.flips));
    }
    schedule = permutation.map(i => schedule[i]);
  }
  for (const g of groups) {
    lines.push(`a${g} = v128.xor(a${g}, c${g});`, `b${g} = v128.xor(b${g}, d${g});`);
  }
  if (!parent) lines.push("}");
  // All inputs have been read. Keep the original four whole-vector stores
  // and their order so overlaps and writes before a trap behave identically.
  for (const lane of groups) {
    for (const [i, row] of ["a", "b"].entries()) {
      lines.push(`v128.store(outCvs, i32x4.shuffle(${row}0, ${row}1,
        ${lane}, ${4 + lane}, ${2 + lane}, ${6 + lane}), ${lane * 32 + i * 16});`);
    }
  }
  if (tail === "suffix") lines.push(
    "for (let block: usize = final + 1; block < 16; ++block) {",
    "  compressCV(outCvs, chunkDataPtr + block * BLOCK_LEN, 0, BLOCK_LEN, block == 15 ? FLAG_CHUNK_END : 0, outCvs);",
    "}",
  );
  return lines.concat("}").join("\n");
}

function vectorParentRounds(): string {
  const header = [
    "function __asSimdBlakeParentColumns(blockPtr: usize, outCVPtr: usize): void {",
    "let a = v128.load(IV_PTR);",
    "let b = v128.load(IV_PTR, 16);",
    "let c = i32x4(<i32>IV0, <i32>IV1, <i32>IV2, <i32>IV3);",
    "let d = i32x4(0, 0, BLOCK_LEN, FLAG_PARENT);",
  ];
  const lines = header.concat(Array.from({ length: 16 }, (_, i) =>
    `const __blakeM${i} = load<i32>(blockPtr, ${4 * i});`));
  let schedule = permutation.map((_, i) => i);
  for (let round = 0; round < 7; round++) {
    for (let half = 0; half < 2; half++) {
      if (half) lines.push(rotateRow("b", 1), rotateRow("c", 2), rotateRow("d", 3));
      const x = message(schedule, half * 8);
      const y = message(schedule, half * 8 + 1);
      lines.push(...vectorG("a", "b", "c", "d", x, y));
      if (half) lines.push(rotateRow("b", 3), rotateRow("c", 2), rotateRow("d", 1));
    }
    schedule = permutation.map(i => schedule[i]);
  }
  lines.push("v128.store(outCVPtr, v128.xor(a, c));",
    "v128.store(outCVPtr, v128.xor(b, d), 16);");
  lines.push("}");
  return lines.join("\n");
}

/** Finalize the short chunk while the full chunks keep running. */
function partialChunkRounds(full: 2 | 3 = 3): string {
  const lanes = [0, 1, 2, 3];
  const name = full === 3 ? "__asSimdBlakePartialGroup" : "__asSimdBlakePartialThree";
  const selectLane = (lane: number, normal: string, tail: string) =>
    lane === full ? tail : lane < full ? normal : "0";
  const lines = [
    `function ${name}(src: usize, counter: u64, short: usize): void {`,
    "const lastBlock = (short - 1) / BLOCK_LEN;",
    "const tailBytes = short - lastBlock * BLOCK_LEN;",
    "const fullBytes = short - (short % BLOCK_LEN);",
    `const tail = src + ${full} * CHUNK_LEN;`,
    "if (tailBytes < BLOCK_LEN) {",
    "memory.fill(BLOCK_BUF_V, 0, BLOCK_LEN);",
    "memory.copy(BLOCK_BUF_V, tail + fullBytes, tailBytes);",
    "}",
    ...Array.from({ length: 8 }, (_, i) => `let r${i} = i32x4.splat(<i32>IV${i});`),
    `const counters = i32x4(${lanes.map(i => `<i32>(counter + ${i})`).join(", ")});`,
    `const highCounters = i32x4(${lanes.map(i => `<i32>((counter + ${i}) >> 32)`).join(", ")});`,
    "for (let block: usize = 0; block < 16; block++) {",
    "const off = block * BLOCK_LEN;",
    "const start = block == 0 ? FLAG_CHUNK_START : 0;",
    "const end = block == 15 ? FLAG_CHUNK_END : 0;",
    "const finish = block == lastBlock;",
    "const last = off < fullBytes ? tail + off : BLOCK_BUF_V;",
    ...lanes.map(i => `let r${8 + i} = i32x4.splat(<i32>IV${i});`),
    "let r12 = counters;",
    "let r13 = highCounters;",
    `let r14 = i32x4(${lanes.map(i => selectLane(i, "64", "finish ? <i32>tailBytes : 64")).join(", ")});`,
    `let r15 = i32x4(${lanes.map(i => selectLane(i, "<i32>(start | end)", "<i32>(start | (finish ? FLAG_CHUNK_END : 0))")).join(", ")});`,
  ];
  for (let i = 0; i < 4; i++) {
    for (const lane of lanes) {
      const ptr = lane === full ? "last" : `src + off + ${lane} * CHUNK_LEN`;
      const value = lane > full ? "i32x4.splat(0)" : `v128.load(${ptr}, ${i * 16})`;
      lines.push(`const t${i}_${lane} = ${value};`);
    }
    for (const lane of lanes) {
      const pair = lane & 2;
      const word = lane & 1;
      lines.push(`const u${i}_${lane} = v128.shuffle<i32>(t${i}_${word * 2}, t${i}_${word * 2 + 1}, ${pair}, ${pair + 4}, ${pair + 1}, ${pair + 5});`);
    }
    for (const lane of lanes) {
      const pair = lane & 2;
      const word = (lane & 1) * 2;
      lines.push(`const m${i * 4 + lane} = v128.shuffle<i32>(u${i}_${pair}, u${i}_${pair + 1}, ${word}, ${word + 1}, ${word + 4}, ${word + 5});`);
    }
  }
  let schedule = permutation.map((_, i) => i);
  for (let round = 0; round < 7; round++) {
    for (let half = 0; half < 2; half++) {
      for (const group of lanes) {
        const [a, b, c, d] = lanes.map(row => `r${4 * row + ((group + half * row) & 3)}`);
        const i = half * 8 + group * 2;
        lines.push(...vectorG(a, b, c, d, `m${schedule[i]}`, `m${schedule[i + 1]}`));
      }
    }
    schedule = permutation.map(i => schedule[i]);
  }
  const laneWords = (lane: number, word: number) =>
    `i32x4(${lanes.map(i => `i32x4.extract_lane(r${word + i}, ${lane})`).join(", ")})`;
  const writeLane = (lane: number) => [0, 4].map(word =>
    `v128.store(SIMD_OUT_V, ${laneWords(lane, word)}, ${lane * 32 + word * 4});`);
  lines.push(...Array.from({ length: 8 }, (_, i) => `r${i} = v128.xor(r${i}, r${i + 8});`),
    "if (finish) {", ...writeLane(full), "}", "}",
    ...lanes.slice(0, full).flatMap(writeLane), "}");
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

/** Use both remaining lanes of the pinned two-chunk compressor for a second G update. */
export function scheduleBlakePairedColumns(parser: Parser): boolean {
  for (const owner of parser.sources) {
    if (!owner.statements.some(node =>
          node instanceof FunctionDeclaration && node.name.text === "compress2Chunks") ||
        fingerprint(owner) !== chunkBatch ||
        !importedPinned(parser, owner, "./constants", constants)) continue;
    const directory = owner.internalPath.slice(0, owner.internalPath.lastIndexOf("/") + 1);
    const definitions = parser.sources.find(source => source.internalPath === directory + "constants");
    if (!definitions || fingerprint(definitions) !== constants) continue;
    const pair = owner.statements.find(node =>
      node instanceof FunctionDeclaration && node.name.text === "compress2Chunks");
    if (!(pair instanceof FunctionDeclaration) || !(pair.body instanceof BlockStatement)) continue;
    const [replacement] = parseGenerated(parser, owner, pairedColumns(), 1);
    if (!(replacement instanceof FunctionDeclaration) || !(replacement.body instanceof BlockStatement)) return false;
    pair.body = replacement.body;
    return true;
  }
  return false;
}

function mixColumns({ cv, input, out, initial, groups }: Columns): string {
  const used = new Set([cv, input, out, ...initial.flatMap(value => value.match(/[A-Za-z_$][\w$]*/g) ?? [])]);
  const local = (name: string) => {
    while (used.has(name)) name += "_";
    used.add(name);
    return name;
  };
  const [a, b, c, d] = ["a", "b", "c", "d"].map(local);
  const rows = [a, b, c, d];
  const words = Array.from({ length: 16 }, (_, i) => local(`__blakeM${i}`));
  const lines = [
    "function __asSimdBlakeColumns(): void {",
    `if (u64(${out}) + 32 <= (u64(memory.size()) << 16)) {`,
    `let ${a} = v128.load(${cv});`,
    `let ${b} = v128.load(${cv}, 16);`,
    `let ${c} = i32x4(${initial.slice(0, 4).join(", ")});`,
    `let ${d} = i32x4(${initial.slice(4).join(", ")});`,
    ...words.map((word, i) => `const ${word} = load<i32>(${input}, ${i * 4});`),
  ];
  const shuffle = (row: string, lanes: number[]) =>
    `${row} = v128.shuffle<i32>(${row}, ${row}, ${lanes.join(", ")});`;
  const pack = (indices: number[]) => `i32x4(${indices.map(i => words[i]).join(", ")})`;
  const identity = [0, 1, 2, 3];
  let layout = rows.map(() => identity);
  const arrange = (next: number[][]) => {
    for (const [i, row] of rows.entries()) {
      const lanes = next[i].map(lane => layout[i].indexOf(lane));
      if (lanes.some((lane, j) => lane !== j)) lines.push(shuffle(row, lanes));
    }
    layout = next;
  };
  // Keep the current lane order between mixers. Consecutive groups with
  // the same dependencies need no shuffles, including arbitrary diagonals.
  for (const { lanes, left, right, turns } of groups) {
    arrange(lanes);
    lines.push(...vectorG(a, b, c, d, pack(left), pack(right), undefined, turns));
  }
  arrange(rows.map(() => identity));
  lines.push(`v128.store(${out}, v128.xor(${a}, ${c}));`,
    `v128.store(${out}, v128.xor(${b}, ${d}), 16);`, "return;", "}", "}");
  return lines.join("\n");
}

/** Pack four independent add/xor/rotate chains at a time. The scalar
 * fallback preserves writes made before an out-of-bounds output store. */
export function scheduleBlakeColumns(parser: Parser, includeTail = true): boolean {
  const candidates = [...arxColumns(parser)];
  const bySource = new Map<Source, typeof candidates>();
  for (const candidate of candidates) {
    const owners = bySource.get(candidate.owner) ?? [];
    owners.push(candidate);
    bySource.set(candidate.owner, owners);
  }
  let changed = false;
  for (const [owner, plans] of bySource) {
    const distances = new Set(plans.flatMap(({ columns }) => columns.groups.flatMap(group => group.turns)));
    const source = [...generatedRotates([...distances]), ...plans.map(plan => mixColumns(plan.columns))].join("\n");
    const statements = parseGenerated(parser, owner, source, distances.size + plans.length);
    if (statements.length !== distances.size + plans.length) continue;
    if (includeTail && owner.internalPath.endsWith("/compress") && fingerprint(owner) === compressor) {
      const directory = owner.internalPath.slice(0, -"compress".length);
      const definitions = parser.sources.find(current => current.internalPath === directory + "constants");
      const chunks = parser.sources.find(current => current.internalPath === directory + "compress_simd");
      if (chunks && definitions && fingerprint(definitions) === constants) rewriteTail(parser, chunks);
    }
    for (const [i, plan] of plans.entries()) {
      const fast = statements[distances.size + i];
      if (!(fast instanceof FunctionDeclaration) || !(fast.body instanceof BlockStatement)) continue;
      plan.body.statements.unshift(...fast.body.statements);
      changed = true;
    }
    owner.statements.push(...statements.slice(0, distances.size));
  }
  return changed;
}

const batchGuard = `
    const limit = u64(memory.size()) << 16;
    const scratchEnd = max<usize>(
      max<usize>(CHUNK_CV_V + 32, max<usize>(BLOCK_BUF_V + 64, CV_STACK_V + MAX_DEPTH * 32)),
      max<usize>(max<usize>(PARENT_BUF_V + 64, MERGE_TMP_V + 32),
        max<usize>(max<usize>(KEY_BUF_V + 32, SIMD_OUT_V + 160), IV_PTR + 32)),
    );
    if (inPtr >= scratchEnd && outPtr >= scratchEnd &&
        u64(inPtr) + inLen <= limit && u64(outPtr) + 32 <= limit)
`;

const twoParentCVs = `compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V);
        compressCV(IV_PTR, SIMD_OUT_V + 64, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V + 32);`;

const batchDispatch = `
  if (inLen == 2 * CHUNK_LEN || inLen == 4 * CHUNK_LEN) {
    ${batchGuard} {
      vInit();
      if (inLen == 2 * CHUNK_LEN) {
        compress2Chunks(inPtr, KEY_BUF_V, 0, 0, SIMD_OUT_V);
      } else {
        compress4Chunks(inPtr, KEY_BUF_V, 0, 0, SIMD_OUT_V);
        ${twoParentCVs}
      }
      const rootBlock = inLen == 2 * CHUNK_LEN ? SIMD_OUT_V : PARENT_BUF_V;
      compressCV(IV_PTR, rootBlock, 0, BLOCK_LEN, FLAG_PARENT | FLAG_ROOT, outPtr);
      return;
    }
  }
`;

const twoChunkDispatch = `
  if (inLen == 2 * CHUNK_LEN) {
    ${batchGuard} {
      vInit();
      compress2Chunks(inPtr, KEY_BUF_V, 0, 0, SIMD_OUT_V);
      compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT | FLAG_ROOT, outPtr);
      return;
    }
  }
`;

const partialPairDispatch = `
  if (inLen > CHUNK_LEN && inLen < 2 * CHUNK_LEN) {
    ${batchGuard} {
      vInit();
      __asSimdBlakePairedTail(inPtr, inLen - CHUNK_LEN);
      compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT | FLAG_ROOT, outPtr);
      return;
    }
  }
`;

// Each four-chunk batch is a complete subtree. Count subtrees instead of
// leaves when merging the stack, and hold back the rightmost root input.
function batchTree(partial: boolean, separateSmallGroups: boolean, limit: boolean): string {
  const remaining = "const remaining = inLen & (4 * CHUNK_LEN - 1);";
  const firstGroup = separateSmallGroups ? 8 : 4;
  const exact = `inLen >= ${firstGroup} * CHUNK_LEN && (inLen & (4 * CHUNK_LEN - 1)) == 0`;
  return `
  ${partial ? remaining : ""}
  if (((${exact}) ${partial ? "|| remaining > 3 * CHUNK_LEN" : ""})${limit ? " && inLen <= 8 * CHUNK_LEN" : ""}) {
    ${batchGuard} {
      vInit();
      const groups = <i32>(inLen / (4 * CHUNK_LEN)) ${partial ? "+ <i32>(remaining != 0)" : ""};
      for (let group = 0; group < groups; group++) {
        ${partial ? `
        const ptr = inPtr + <usize>group * (4 * CHUNK_LEN);
        const counter = <u64>group * 4;
        if (group + 1 == groups && remaining != 0) {
          __asSimdBlakePartialGroup(ptr, counter, remaining - 3 * CHUNK_LEN);
        } else {
          compress4Chunks(ptr, KEY_BUF_V, counter, 0, SIMD_OUT_V);
        }` : `
        compress4Chunks(inPtr + <usize>group * (4 * CHUNK_LEN), KEY_BUF_V,
          <u64>group * 4, 0, SIMD_OUT_V);`}
        ${twoParentCVs}
        ${partial ? `
        if (groups == 1) {
          compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT | FLAG_ROOT, outPtr);
          return;
        }` : ""}
        if (group + 1 < groups) {
          const node = CV_STACK_V + <usize>vCvStackLen * 32;
          compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT, node);
          vCvStackLen++;
          vMergeSubtrees(<u64>group + 1);
        } else {
          compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT, SIMD_OUT_V);
        }
      }
      while (vCvStackLen > 0) {
        vCvStackLen--;
        memory.copy(PARENT_BUF_V, CV_STACK_V + <usize>vCvStackLen * 32, 32);
        memory.copy(PARENT_BUF_V + 32, SIMD_OUT_V, 32);
        const root = vCvStackLen == 0;
        compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT | (root ? FLAG_ROOT : 0),
          root ? outPtr : SIMD_OUT_V);
      }
      return;
    }
  }
  `;
}

const pushWholeSubtree = `
        ${twoParentCVs}
        const node = CV_STACK_V + <usize>vCvStackLen * 32;
        compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT, node);
        vCvStackLen++;
        vMergeSubtrees(u64(group) + 1);
`;

const finishRightSubtree = `
      while (vCvStackLen > 0) {
        vCvStackLen--;
        memory.copy(PARENT_BUF_V, CV_STACK_V + <usize>vCvStackLen * 32, 32);
        memory.copy(PARENT_BUF_V + 32, MERGE_TMP_V, 32);
        const root = vCvStackLen == 0;
        compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT | (root ? FLAG_ROOT : 0),
          root ? outPtr : MERGE_TMP_V);
      }
      return;
`;

const remainderChunk = `
function __asSimdBlakeRemainderChunk(src: usize, len: usize, counter: u64, cv: usize): void {
  memory.copy(cv, KEY_BUF_V, 32);
  let offset: usize = 0;
  while (len - offset > BLOCK_LEN) {
    compressCV(cv, src + offset, counter, BLOCK_LEN, offset == 0 ? FLAG_CHUNK_START : 0, cv);
    offset += BLOCK_LEN;
  }
  const tail = len - offset;
  let last = src + offset;
  if (tail != BLOCK_LEN) {
    memory.copy(BLOCK_BUF_V, last, tail);
    memory.fill(BLOCK_BUF_V + tail, 0, usize(BLOCK_LEN) - tail);
    last = BLOCK_BUF_V;
  }
  compressCV(cv, last, counter, u32(tail),
    (offset == 0 ? FLAG_CHUNK_START : 0) | FLAG_CHUNK_END, cv);
}
`;

function shortRemainder(mode: BlakeRemainder): string {
  const full = mode === "full-mixed";
  const two = mode === "two-scalar";
  const mixed = mode === "mixed" || full;
  const condition = full ? "inLen > 4 * CHUNK_LEN && __asSimdRemainder == CHUNK_LEN" :
    two ? "inLen > 5 * CHUNK_LEN && inLen <= 6 * CHUNK_LEN" :
      "inLen > 4 * CHUNK_LEN && __asSimdRemainder != 0 && __asSimdRemainder <= 2 * CHUNK_LEN";
  const firstTail = full ? "" : `
      ${mixed ? "if (!mixedTail)" : ""} {
        __asSimdBlakeRemainderChunk(final, ${two ? "CHUNK_LEN" : "min<usize>(__asSimdRemainder, CHUNK_LEN)"},
          u64(groups) * 4, tailCV);
      }`;
  const secondTail = `
        __asSimdBlakeRemainderChunk(final + CHUNK_LEN, __asSimdRemainder - CHUNK_LEN,
          u64(groups) * 4 + 1, PARENT_BUF_V + 32);
        memory.copy(PARENT_BUF_V, tailCV, 32);
        compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT, MERGE_TMP_V);`;
  const completeTail = "memory.copy(MERGE_TMP_V, tailCV, 32);";
  return `
  const __asSimdRemainder = inLen & (4 * CHUNK_LEN - 1);
  if (${condition}) {
    ${batchGuard} {
      vInit();
      const groups = inLen / (4 * CHUNK_LEN);
      const final = inPtr + groups * (4 * CHUNK_LEN);
      const tailCV = SIMD_OUT_V + 128;
      ${mode === "mixed" ? "const mixedTail = __asSimdRemainder >= CHUNK_LEN;" : ""}
      for (let group: usize = 0; group < groups; group++) {
        const ptr = inPtr + group * (4 * CHUNK_LEN);
        const counter = u64(group) * 4;
        ${mixed ? `if (${full ? "" : "mixedTail && "}group + 1 == groups) {
          compress5Chunks(ptr, KEY_BUF_V, counter, 0, SIMD_OUT_V);
        } else` : ""} {
          compress4Chunks(ptr, KEY_BUF_V, counter, 0, SIMD_OUT_V);
        }
        ${pushWholeSubtree}
      }
      ${firstTail}
      ${full ? completeTail : two ? secondTail :
        `if (__asSimdRemainder > CHUNK_LEN) { ${secondTail} } else { ${completeTail} }`}
      ${finishRightSubtree}
    }
  }
  `;
}

// Two full leaves form the left child of the final subtree. Only its right
// leaf can be partial. Earlier four-leaf subtrees are already on the stack.
const threeChunkTail = `
  const tailBytes = inLen & (4 * CHUNK_LEN - 1);
  if (tailBytes > 2 * CHUNK_LEN && tailBytes <= 3 * CHUNK_LEN) {
    ${batchGuard} {
      vInit();
      const groups = (inLen - tailBytes) / (4 * CHUNK_LEN);
      for (let group: usize = 0; group < groups; group++) {
        compress4Chunks(inPtr + group * (4 * CHUNK_LEN), KEY_BUF_V, u64(group) * 4, 0, SIMD_OUT_V);
        ${pushWholeSubtree}
      }
      __asSimdBlakePartialThree(inPtr + inLen - tailBytes, u64(groups) * 4, tailBytes - 2 * CHUNK_LEN);
      compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V);
      memory.copy(PARENT_BUF_V + 32, SIMD_OUT_V + 64, 32);
      if (vCvStackLen == 0) {
        compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT | FLAG_ROOT, outPtr);
        return;
      }
      compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT, MERGE_TMP_V);
      ${finishRightSubtree}
    }
  }
`;

/** A whole-batch tree can hash every leaf before constructing the root. */
export function scheduleBlakeWholeBatch(
  parser: Parser, mode: "exact" | "tree" | "partial" | "partial-four" | "partial-four-short" |
    "partial-three" | "partial-three-four" | "three" | "0" = "exact",
  includePair = false,
  pairTail?: PairTail,
  parents?: BlakeParents,
  remainder?: BlakeRemainder,
): boolean {
  for (const source of parser.sources) {
    if (!source.text.includes("hashSimdScratch") || fingerprint(source) !== scratchHasher) continue;
    if (!importedPinned(parser, source, "./compress", compressor) ||
        !importedPinned(parser, source, "./compress_simd", chunkBatch) ||
        !importedPinned(parser, source, "./constants", constants)) continue;
    const hash = source.statements.find(node => node instanceof FunctionDeclaration && node.name.text === "hashSimdScratch");
    if (!(hash instanceof FunctionDeclaration) || !(hash.body instanceof BlockStatement)) continue;
    const partial = mode.startsWith("partial");
    const three = mode === "three" || mode.startsWith("partial-three");
    const separateSmallGroups = mode === "exact" || mode === "tree" || mode === "partial" || mode === "partial-three";
    const dispatchCode = `function __asSimdBlakeWholeBatch(): void {
      ${pairTail ? partialPairDispatch : ""}
      ${remainder ? shortRemainder(remainder) : ""}
      ${three ? threeChunkTail : ""}
      ${separateSmallGroups ? batchDispatch : includePair ? twoChunkDispatch : ""}
      ${mode === "exact" || mode === "three" || mode === "0" ? "" :
        batchTree(partial, separateSmallGroups, mode === "partial-four-short")}
    }`;
    const useParents = parents && dispatchCode.includes(twoParentCVs);
    const code = useParents ? dispatchCode.replaceAll(twoParentCVs, parents === "pair"
      ? "__asSimdBlakeParentPair(SIMD_OUT_V, PARENT_BUF_V);"
      : "__asSimdBlakeParentColumns(SIMD_OUT_V, PARENT_BUF_V);\n" +
        "__asSimdBlakeParentColumns(SIMD_OUT_V + 64, PARENT_BUF_V + 32);") : dispatchCode;
    const helperSources = partial || three || pairTail || useParents ? generatedRotates() : [];
    if (partial) helperSources.push(partialChunkRounds());
    if (three) helperSources.push(partialChunkRounds(2));
    if (pairTail) helperSources.push(pairedColumns(pairTail));
    if (useParents) helperSources.push(parents === "pair" ? pairedColumns(undefined, true) : vectorParentRounds());
    if (remainder && remainder !== "full-mixed") helperSources.push(remainderChunk);
    const helpers = helperSources.length ?
      parseGenerated(parser, source, helperSources.join("\n"), helperSources.length) : [];
    if (helpers.length !== helperSources.length) return false;
    const [dispatch] = parseGenerated(parser, source, code, 1);
    if (!(dispatch instanceof FunctionDeclaration) || !(dispatch.body instanceof BlockStatement)) return false;
    hash.body.statements.unshift(...dispatch.body.statements);
    source.statements.push(...helpers);
    return true;
  }
  return false;
}

function scalarChunkLocals(): string {
  const lines = [
    "function __asSimdBlakeScalarChunk(src: usize, key: usize, counter: u64, mode: u32, dst: usize): void {",
    ...Array.from({ length: 8 }, (_, i) => `let v${i} = load<u32>(key, ${4 * i});`),
    "for (let block: usize = 0; block < 16; ++block) {",
    "const ptr = src + block * BLOCK_LEN;",
    ...Array.from({ length: 4 }, (_, i) => `let v${i + 8} = IV${i};`),
    "let v12 = <u32>counter;",
    "let v13 = <u32>(counter >> 32);",
    "let v14 = BLOCK_LEN;",
    "let v15 = mode | (block == 0 ? FLAG_CHUNK_START : 0) | (block == 15 ? FLAG_CHUNK_END : 0);",
    ...Array.from({ length: 16 }, (_, i) => `const m${i} = load<u32>(ptr, ${4 * i});`),
  ];
  let schedule = permutation.map((_, i) => i);
  for (let round = 0; round < 7; round++) {
    for (let half = 0; half < 2; half++) {
      for (let group = 0; group < 4; group++) {
        const [a, b, c, d] = [0, 1, 2, 3].map(row => `v${row * 4 + ((group + half * row) & 3)}`);
        const i = half * 8 + group * 2;
        lines.push(
          `${a} += ${b} + m${schedule[i]};`,
          `${d} = rotr<u32>(${d} ^ ${a}, 16);`,
          `${c} += ${d};`,
          `${b} = rotr<u32>(${b} ^ ${c}, 12);`,
          `${a} += ${b} + m${schedule[i + 1]};`,
          `${d} = rotr<u32>(${d} ^ ${a}, 8);`,
          `${c} += ${d};`,
          `${b} = rotr<u32>(${b} ^ ${c}, 7);`,
        );
      }
    }
    schedule = permutation.map(i => schedule[i]);
  }
  for (let i = 0; i < 8; i++) lines.push(`v${i} ^= v${i + 8};`);
  lines.push("}");
  for (let i = 0; i < 8; i++) lines.push(`store<u32>(dst, v${i}, ${i * 4});`);
  return lines.concat("}").join("\n");
}

const scalarChunkCalls = `
import { compressCV as __asSimdBlakeScalarCV } from "./compress";
function __asSimdBlakeScalarChunk(src: usize, key: usize, counter: u64, mode: u32, dst: usize): void {
  memory.copy(dst, key, 32);
  for (let block: usize = 0; block < 16; ++block) {
    const flags = mode | (block == 0 ? FLAG_CHUNK_START : 0) | (block == 15 ? FLAG_CHUNK_END : 0);
    __asSimdBlakeScalarCV(dst, src + block * BLOCK_LEN, counter, BLOCK_LEN, flags, dst);
  }
}
`;

function scalarBatchDispatch(count: number): string {
  const calls = Array.from({ length: count }, (_, lane) =>
    `__asSimdBlakeScalarChunk(chunkDataPtr + ${lane} * CHUNK_LEN, keyPtr, baseCounter + ${lane},
      modeFlags, outCvs + ${lane} * 32);`);
  return `
function __asSimdBlakeScalarBatch(): void {
  const limit = u64(memory.size()) << 16;
  const inputEnd = u64(chunkDataPtr) + ${count} * CHUNK_LEN;
  const keyEnd = u64(keyPtr) + 32;
  const outEnd = u64(outCvs) + ${count} * 32;
  if (inputEnd <= limit && keyEnd <= limit && outEnd <= limit &&
      (inputEnd <= outCvs || outEnd <= chunkDataPtr) &&
      (keyEnd <= outCvs || outEnd <= keyPtr)) {
    ${calls.join("\n")}
    return;
  }
}
`;
}

/** On scalar targets, keep the chunk state in GP words throughout compression. */
export function scheduleBlakeScalarBatches(parser: Parser, mode: "calls" | "local"): boolean {
  for (const source of parser.sources) {
    if (!source.statements.some(node =>
          node instanceof FunctionDeclaration && node.name.text === "compress2Chunks") ||
        fingerprint(source) !== chunkBatch ||
        !importedPinned(parser, source, "./constants", constants)) continue;
    const folder = source.internalPath.slice(0, source.internalPath.lastIndexOf("/") + 1);
    const definitions = parser.sources.find(node => node.internalPath === folder + "constants");
    const cv = parser.sources.find(node => node.internalPath === folder + "compress");
    if (!definitions || fingerprint(definitions) !== constants || !cv || fingerprint(cv) !== compressor)
      continue;
    const updates: { body: BlockStatement; update: BlockStatement }[] = [];
    for (const count of [2, 4, 5]) {
      const original = source.statements.find(node =>
        node instanceof FunctionDeclaration && node.name.text === `compress${count}Chunks`);
      if (!(original instanceof FunctionDeclaration) || !(original.body instanceof BlockStatement)) return false;
      const [dispatch] = parseGenerated(parser, source, scalarBatchDispatch(count), 1);
      if (!(dispatch instanceof FunctionDeclaration) || !(dispatch.body instanceof BlockStatement)) return false;
      updates.push({ body: original.body, update: dispatch.body });
    }

    const helpers = mode === "local"
      ? parseGenerated(parser, source, scalarChunkLocals(), 1)
      : parseGenerated(parser, source, scalarChunkCalls, 2);
    if (!(helpers.at(-1) instanceof FunctionDeclaration)) return false;
    source.statements.push(...helpers);
    for (const { body, update } of updates) body.statements.unshift(...update.statements);
    return true;
  }
  return false;
}
