import { ASTBuilder, BlockStatement, ForStatement, FunctionDeclaration, Source, Tokenizer, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { matchingChainSafeSources } from "./chainsafe-source.js";
export const chacha20Digest = "a3d74a4ed680f8a9928d70a2dd6e8e46aa81129ede82b5b9250a8231385a1c2b";
const registers = Array.from({ length: 16 }, (_, i) => i);
const lanes = [0, 1, 2, 3];
function quarterRoundOperations(statements) {
    const lines = statements.map(statement => ASTBuilder.build(statement));
    const operations = [];
    for (let i = 0; i < lines.length; i++) {
        const add = /^x(\d+) = x\1 \+ x(\d+)$/.exec(lines[i]);
        if (add) {
            const dst = Number(add[1]), src = Number(add[2]);
            operations.push({ dst, src, code: `x${dst} = i32x4.add(x${dst}, x${src});` });
            continue;
        }
        const xor = /^x(\d+) \^= x(\d+)$/.exec(lines[i]);
        const rotate = /^x(\d+) = rotl\(x\1, (7|8|12|16)\)$/.exec(lines[i + 1] ?? "");
        if (!xor || !rotate || xor[1] !== rotate[1])
            return undefined;
        const dst = Number(xor[1]), src = Number(xor[2]);
        operations.push({ dst, src, code: `x${dst} = __asSimdChaChaRotate${rotate[2]}(v128.xor(x${dst}, x${src}));` });
        i++;
    }
    return operations;
}
function interleave(operations) {
    const groups = [...registers];
    for (const { dst, src } of operations) {
        if (dst >= groups.length || src >= groups.length)
            return undefined;
        const first = groups[dst], second = groups[src];
        if (first !== second) {
            for (const n of registers)
                if (groups[n] === second)
                    groups[n] = first;
        }
    }
    const stages = new Map();
    for (const { dst, code } of operations) {
        const group = groups[dst];
        let chain = stages.get(group);
        if (!chain)
            stages.set(group, chain = []);
        chain.push(code);
    }
    const chains = [...stages.values()];
    if (chains.length !== 4 || chains.some(chain => chain.length !== 8))
        return undefined;
    return chains[0].flatMap((_, stage) => chains.map(chain => chain[stage]));
}
function initialWords(core) {
    const values = new Map();
    for (const statement of core.statements) {
        if (!(statement instanceof VariableStatement))
            continue;
        for (const decl of statement.declarations) {
            const name = /^j(\d+)$/.exec(decl.name.text);
            if (name && decl.initializer)
                values.set(Number(name[1]), ASTBuilder.build(decl.initializer));
        }
    }
    if (values.size !== 16 || !registers.every(i => values.has(i)))
        return undefined;
    return registers.map(i => values.get(i));
}
function rowSchedule(words, operations) {
    const quarter = operations.filter(({ dst, src }) => ((dst | src) & 3) === 0);
    if (quarter.length !== 8)
        return;
    const blocks = [0, 1];
    const name = (block, row) => `row${block}_${row}`;
    const initial = (block, row) => {
        if (row === 0)
            return `i32x4(${words.slice(0, 4).join(", ")})`;
        if (row !== 3)
            return `v128.load(key, ${16 * (row - 1)})`;
        return `i32x4.replace_lane(v128.load(input), 0, ${block === 0 ? "counter" : "counter + 1"})`;
    };
    const work = quarter.flatMap(({ code }) => blocks.map(block => code.replace(/\bx(\d+)\b/g, (_, index) => name(block, Number(index) / 4))));
    const rotateRows = (direction) => lanes.slice(1).flatMap(row => blocks.map(block => {
        const vector = name(block, row);
        const order = lanes.map(lane => (lane + row * direction + 4) % 4).join(", ");
        return `${vector} = i32x4.shuffle(${vector}, ${vector}, ${order});`;
    }));
    return {
        bytes: 128,
        load: blocks.flatMap(block => lanes.map(row => `let ${name(block, row)} = ${initial(block, row)};`)),
        rounds: [work, [...rotateRows(1), ...work, ...rotateRows(-1)]],
        save: blocks.flatMap(block => lanes.map(row => {
            const offset = block * 64 + row * 16;
            return `v128.store(out, v128.xor(i32x4.add(${name(block, row)}, ${initial(block, row)}), v128.load(payload, ${offset})), ${offset});`;
        })),
    };
}
export function chacha20Schedule(core, rows = false) {
    const loop = core.statements.find(node => node instanceof ForStatement);
    if (!(loop instanceof ForStatement) || !(loop.body instanceof BlockStatement) || loop.body.statements.length !== 96)
        return undefined;
    const words = initialWords(core);
    if (!words)
        return undefined;
    const middle = loop.body.statements.length / 2;
    const halves = [loop.body.statements.slice(0, middle), loop.body.statements.slice(middle)];
    const columns = quarterRoundOperations(halves[0]);
    const diagonals = quarterRoundOperations(halves[1]);
    if (!columns || !diagonals)
        return undefined;
    if (rows)
        return rowSchedule(words, columns);
    const firstRound = interleave(columns), secondRound = interleave(diagonals);
    if (!firstRound || !secondRound)
        return undefined;
    const state = words.map((value, i) => i === 12 ? "i32x4(counter, counter + 1, counter + 2, counter + 3)" :
        `i32x4.splat(${value})`);
    const load = state.map((value, i) => `let x${i} = ${value};`);
    const save = [];
    for (const row of lanes) {
        const first = row * 4;
        for (const n of lanes)
            save.push(`x${first + n} = i32x4.add(x${first + n}, ${state[first + n]});`);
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
    return { bytes: 256, load, rounds: [firstRound, secondRound], save };
}
export function chachaRotateHelpers() {
    return [7, 8, 12, 16].map(bits => {
        const op = bits % 8 === 0
            ? `i8x16.shuffle(v, v, ${registers.map(i => (i & ~3) | ((i + 4 - bits / 8) & 3)).join(", ")})`
            : `v128.or(i32x4.shl(v, ${bits}), i32x4.shr_u(v, ${32 - bits}))`;
        return `@inline function __asSimdChaChaRotate${bits}(v: v128): v128 { return ${op}; }`;
    });
}
const streamPrefix = (rowTail) => `
function __asSimdChaChaStream(): void {
  let i: u32 = 0;
  if (dataLength <= u32(CHACHA20_INPUT_LENGTH)) {
    while (dataLength - i >= 256) {
      const counter = load<u32>(counterPtr);
      if (counter > 0xfffffffb) break;
      __asSimdChaChaFour(outputPtr + i, inputPtr + i, keyPtr, counterPtr, <i32>counter);
      store<u32>(counterPtr, counter + 4);
      i += 256;
    }${rowTail ? `
    if (dataLength - i >= 128) {
      const counter = load<u32>(counterPtr);
      if (counter <= 0xfffffffd) {
        __asSimdChaChaTwo(outputPtr + i, inputPtr + i, keyPtr, counterPtr, <i32>counter);
        store<u32>(counterPtr, counter + 2);
        i += 128;
      }
    }` : ""}
  }
}
`;
export function packChaChaStream(parser, rowTail = false) {
    let changed = 0;
    for (const source of matchingChainSafeSources(parser, undefined, chacha20Digest, "core")) {
        const find = (name) => source.statements.find(node => node instanceof FunctionDeclaration && node.name.text === name);
        const core = find("core"), stream = find("doStreamXORUpdate");
        if (!(core instanceof FunctionDeclaration) || !(core.body instanceof BlockStatement) ||
            !(stream instanceof FunctionDeclaration) || !(stream.body instanceof BlockStatement))
            continue;
        const outer = stream.body.statements[0];
        if (!(outer instanceof ForStatement) || !(outer.initializer instanceof VariableStatement))
            continue;
        const schedule = chacha20Schedule(core.body);
        if (!schedule)
            continue;
        const tail = rowTail ? chacha20Schedule(core.body, true) : undefined;
        if (rowTail && !tail)
            continue;
        const kernel = (name, plan) => [
            `function ${name}(out: usize, payload: usize, key: usize, input: usize, counter: i32): void {`,
            ...plan.load,
            "for (let round = 0; round < 10; ++round) {",
            ...plan.rounds.flat(),
            "}",
            ...plan.save,
            "}",
        ].join("\n");
        const definitions = [
            kernel("__asSimdChaChaFour", schedule), ...(tail ? [kernel("__asSimdChaChaTwo", tail)] : []),
            ...chachaRotateHelpers(),
        ];
        const text = new Source(0, source.normalizedPath, [streamPrefix(rowTail), ...definitions].join("\n"));
        const previous = parser.currentSource;
        try {
            parser.currentSource = source;
            const tokens = new Tokenizer(text);
            const entry = parser.parseTopLevelStatement(tokens);
            if (!(entry instanceof FunctionDeclaration) || !(entry.body instanceof BlockStatement))
                continue;
            const helpers = definitions.map(() => parser.parseTopLevelStatement(tokens));
            if (!helpers.every(helper => helper instanceof FunctionDeclaration))
                continue;
            outer.initializer = null;
            stream.body.statements.unshift(...entry.body.statements);
            source.statements.push(...helpers);
            changed++;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return changed;
}
