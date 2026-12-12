import {
  ASTBuilder, BlockStatement, ForStatement, FunctionDeclaration, Parser, Source,
  SourceKind, Statement, Tokenizer, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { matchingChainSafeSources } from "./chainsafe-source.js";

export const chacha20Digest = "a3d74a4ed680f8a9928d70a2dd6e8e46aa81129ede82b5b9250a8231385a1c2b";
const registers = Array.from({ length: 16 }, (_, i) => i);
const lanes = [0, 1, 2, 3];

interface Operation {
  dst: number;
  src: number;
  code: string;
}

function quarterRoundOperations(statements: Statement[]): Operation[] | undefined {
  const lines = statements.map(statement => ASTBuilder.build(statement));
  const operations: Operation[] = [];
  for (let i = 0; i < lines.length; i++) {
    const add = /^x(\d+) = x\1 \+ x(\d+)$/.exec(lines[i]);
    if (add) {
      const dst = Number(add[1]), src = Number(add[2]);
      operations.push({ dst, src, code: `x${dst} = i32x4.add(x${dst}, x${src});` });
      continue;
    }
    const xor = /^x(\d+) \^= x(\d+)$/.exec(lines[i]);
    const rotate = /^x(\d+) = rotl\(x\1, (7|8|12|16)\)$/.exec(lines[i + 1] ?? "");
    if (!xor || !rotate || xor[1] !== rotate[1]) return undefined;
    const dst = Number(xor[1]), src = Number(xor[2]);
    operations.push({ dst, src, code: `x${dst} = __asSimdChaChaRotate${rotate[2]}(v128.xor(x${dst}, x${src}));` });
    i++;
  }
  return operations;
}

/** All operations within a connected component retain their input order. */
function interleave(operations: Operation[]): string[] | undefined {
  const groups = [...registers];
  for (const { dst, src } of operations) {
    if (dst >= groups.length || src >= groups.length) return undefined;
    const first = groups[dst], second = groups[src];
    if (first !== second) {
      for (const n of registers) if (groups[n] === second) groups[n] = first;
    }
  }
  const stages = new Map<number, string[]>();
  for (const { dst, code } of operations) {
    const group = groups[dst];
    let chain = stages.get(group);
    if (!chain) stages.set(group, chain = []);
    chain.push(code);
  }
  const chains = [...stages.values()];
  if (chains.length !== 4 || chains.some(chain => chain.length !== 8)) return undefined;
  return chains[0].flatMap((_, stage) => chains.map(chain => chain[stage]));
}

function initialState(core: BlockStatement): string[] | undefined {
  const values = new Map<number, string>();
  for (const statement of core.statements) {
    if (!(statement instanceof VariableStatement)) continue;
    for (const decl of statement.declarations) {
      const name = /^j(\d+)$/.exec(decl.name.text);
      if (name && decl.initializer) values.set(Number(name[1]), ASTBuilder.build(decl.initializer));
    }
  }
  if (values.size !== 16 || !registers.every(i => values.has(i))) return undefined;
  // The original counter word varies by block. Key and nonce words remain
  // the same in every lane, using the scalar core's own initial expressions.
  return registers.map(i => i === 12 ? "i32x4(counter, counter + 1, counter + 2, counter + 3)" :
    `i32x4.splat(${values.get(i)})`);
}

export function chacha20Schedule(core: BlockStatement): {
  load: string[]; rounds: [string[], string[]]; save: string[];
} | undefined {
  const loop = core.statements.find(node => node instanceof ForStatement);
  if (!(loop instanceof ForStatement) || !(loop.body instanceof BlockStatement) || loop.body.statements.length !== 96)
    return undefined;
  const state = initialState(core);
  if (!state) return undefined;
  const middle = loop.body.statements.length / 2;
  const halves = [loop.body.statements.slice(0, middle), loop.body.statements.slice(middle)];
  const rounds = halves.map(half => {
    const operations = quarterRoundOperations(half);
    return operations && interleave(operations);
  });
  if (!rounds[0] || !rounds[1]) return undefined;
  const load = state.map((value, i) => `let x${i} = ${value};`);
  const save: string[] = [];
  for (const row of lanes) {
    const first = row * 4;
    for (const n of lanes) save.push(`x${first + n} = i32x4.add(x${first + n}, ${state[first + n]});`);
    // Zip word pairs, then take the two halves belonging to each block.
    for (const n of lanes) {
      const word = first + 2 * (n & 1);
      const half = n & 2;
      save.push(`const p${row}_${n} = i32x4.shuffle(x${word}, x${word + 1},
        ${half}, ${half + 4}, ${half + 1}, ${half + 5});`);
    }
    for (const block of lanes) {
      const vector = block & 2;
      const half = (block & 1) * 2;
      const offset = 64 * block + 16 * row;
      const key = `i32x4.shuffle(p${row}_${vector}, p${row}_${vector + 1},
        ${half}, ${half + 1}, ${half + 4}, ${half + 5})`;
      save.push(`v128.store(out, v128.xor(${key}, v128.load(payload, ${offset})), ${offset});`);
    }
  }
  return { load, rounds: [rounds[0], rounds[1]], save };
}

export function chachaRotateHelpers(): string[] {
  return [7, 8, 12, 16].map(bits => {
    const op = bits % 8 === 0
      ? `i8x16.shuffle(v, v, ${registers.map(i => (i & ~3) | ((i + 4 - bits / 8) & 3)).join(", ")})`
      : `v128.or(i32x4.shl(v, ${bits}), i32x4.shr_u(v, ${32 - bits}))`;
    return `@inline function __asSimdChaChaRotate${bits}(v: v128): v128 { return ${op}; }`;
  });
}

const prefix = `
function __asSimdChaChaStream(): void {
  let i: u32 = 0;
  if (dataLength <= u32(CHACHA20_INPUT_LENGTH)) {
    while (dataLength - i >= 256) {
      const counter = load<u32>(counterPtr);
      if (counter > 0xfffffffb) break;
      __asSimdChaChaFour(outputPtr + i, inputPtr + i, keyPtr, counterPtr, <i32>counter);
      store<u32>(counterPtr, counter + 4);
      i += 256;
    }
  }
}
`;

export function packChaChaStream(parser: Parser): number {
  let changed = 0;
  for (const source of matchingChainSafeSources(parser, "chacha20", chacha20Digest)) {
    const find = (name: string) => source.statements.find(node => node instanceof FunctionDeclaration && node.name.text === name);
    const core = find("core"), stream = find("doStreamXORUpdate");
    if (!(core instanceof FunctionDeclaration) || !(core.body instanceof BlockStatement) ||
        !(stream instanceof FunctionDeclaration) || !(stream.body instanceof BlockStatement)) continue;
    const outer = stream.body.statements[0];
    if (!(outer instanceof ForStatement) || !(outer.initializer instanceof VariableStatement)) continue;
    const schedule = chacha20Schedule(core.body);
    if (!schedule) continue;
    const kernel = [
      "function __asSimdChaChaFour(out: usize, payload: usize, key: usize, input: usize, counter: i32): void {",
      ...schedule.load,
      "for (let round = 0; round < 10; ++round) {",
      ...schedule.rounds.flat(),
      "}",
      ...schedule.save,
      "}",
    ].join("\n");

    const text = new Source(SourceKind.User, source.normalizedPath, [prefix, kernel, ...chachaRotateHelpers()].join("\n"));
    const previous = parser.currentSource;
    try {
      parser.currentSource = source;
      const tokens = new Tokenizer(text);
      const entry = parser.parseTopLevelStatement(tokens);
      if (!(entry instanceof FunctionDeclaration) || !(entry.body instanceof BlockStatement)) continue;
      const helpers = Array.from({ length: 5 }, () => parser.parseTopLevelStatement(tokens));
      if (!helpers.every(helper => helper instanceof FunctionDeclaration)) continue;
      // The matched stream takes four fixed, distinct library buffers.
      // Only complete groups with safe counters enter the SIMD loop.
      outer.initializer = null;
      stream.body.statements.unshift(...entry.body.statements);
      source.statements.push(...helpers);
      changed++;
    } finally {
      parser.currentSource = previous;
    }
  }
  return changed;
}
