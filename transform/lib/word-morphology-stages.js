import { CallExpression, IntegerLiteralExpression, ParenthesizedExpression, } from "assemblyscript/dist/assemblyscript.js";
import { factoredMorphology, morphologyInputs } from "./morphology-pattern.js";
import { walk } from "./source-tree.js";
import { wordStreamLoops, wordStreamName as name, wordStreamSetup } from "./word-stream-loop.js";
function match(root, aliases, vector, lane) {
    const positions = new Map([...aliases.keys()].map((id, i) => [id, i]));
    for (const [id, initializer] of aliases) {
        const before = positions.get(id);
        let ambiguous = false;
        walk(initializer, node => {
            const reference = name(node);
            if (reference !== undefined && (positions.get(reference) ?? -1) >= before)
                ambiguous = true;
        });
        if (ambiguous)
            return;
    }
    const visited = new Set();
    function resolve(input) {
        let limit = aliases.size;
        for (;;) {
            if (input instanceof ParenthesizedExpression) {
                input = input.expression;
                continue;
            }
            const id = name(input);
            const index = id === undefined ? undefined : positions.get(id);
            if (id === undefined || index === undefined || index >= limit)
                return input;
            visited.add(id);
            limit = index;
            input = aliases.get(id);
        }
    }
    const resolved = resolve(root);
    if (!(resolved instanceof CallExpression))
        return;
    const outer = /^(min|max)<([iu](?:8|16|32))>$/.exec(lane(resolved) ?? "");
    if (!outer)
        return;
    const [, op, type] = outer;
    const inner = `${op === "max" ? "min" : "max"}<${type}>`;
    function splitThree(term, method) {
        const leaves = [];
        function visit(value, depth) {
            const node = resolve(value);
            if (depth < 2 && node instanceof CallExpression && node.args.length === 2 && lane(node) === method) {
                visit(node.args[0], depth + 1);
                visit(node.args[1], depth + 1);
            }
            else
                leaves.push(node);
        }
        visit(term, 0);
        return leaves.length === 3 ? leaves : undefined;
    }
    const stages = splitThree(root, outer[0]);
    if (!stages)
        return;
    const all = new Set();
    const groups = [];
    let src;
    for (const stage of stages) {
        const leaves = splitThree(stage, inner);
        if (!leaves)
            return;
        const group = new Set();
        for (const leaf of leaves) {
            if (!(leaf instanceof CallExpression) || vector(leaf) !== "load" || leaf.typeArguments?.length ||
                leaf.args.length < 1 || leaf.args.length > 2)
                return;
            const [ptr, immediate] = leaf.args;
            const source = name(ptr);
            if (!source || aliases.has(source) || src !== undefined && source !== src ||
                (immediate && !(immediate instanceof IntegerLiteralExpression)))
                return;
            const offset = immediate instanceof IntegerLiteralExpression ? i64_to_f64(immediate.value) : 0;
            if (offset < 0 || offset > 0xfffffff0)
                return;
            src = source;
            group.add(offset);
            all.add(offset);
        }
        if (group.size !== 3)
            return;
        groups.push(group);
    }
    const offsets = morphologyInputs(groups);
    if (!src || !offsets || all.size !== 5 || visited.size !== aliases.size ||
        Math.max(...offsets) - Math.min(...offsets) > 16)
        return;
    return { src, lane: type, outerMax: op === "max", offsets };
}
function body({ lane, outerMax, offsets }, helper, prefix, rolling) {
    const operation = (max) => `${prefix}.borrowExtremum<${lane}, ${max ? "bool" : "i32"}, bool>`;
    const outer = operation(outerMax), inner = operation(!outerMax);
    const calculate = (loads) => {
        const words = offsets.map(loads);
        return factoredMorphology(words, (a, b) => `${inner}(${a}, ${b})`, (a, b) => `${outer}(${a}, ${b})`);
    };
    const start = Math.min(...offsets), end = Math.max(...offsets);
    const load = (offset) => `load<u64>(src, ${offset})`;
    const carried = Math.ceil((end - start) / 8);
    const words = Array.from({ length: carried + 2 }, (_, i) => `word${i}`);
    const reconstruct = (offset) => {
        const word = Math.floor((offset - start) / 8), shift = (offset - start) % 8 * 8;
        return shift ? `((${words[word]} >> ${shift}) | (${words[word + 1]} << ${64 - shift}))` : words[word];
    };
    const fast = rolling ? `
    const span = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    const srcEnd = u64(src) + span + ${end};
    if (blocks >= 8 && srcEnd <= limit && u64(dst) + span <= limit &&
        (u64(dst) <= u64(src) + ${start} || u64(dst) >= srcEnd)) {
      remaining = 1;
      const stop = dst + (usize(blocks - 1) << 4);
      ${words.slice(0, carried).map((word, i) => `let ${word} = ${load(start + 8 * i)};`).join("\n")}
      while (dst != stop) {
        ${words.slice(carried).map((word, i) => `const ${word} = ${load(start + 8 * (i + carried))};`).join("\n")}
        ${prefix}.write(dst, ${calculate(reconstruct)}, ${calculate(offset => reconstruct(offset + 8))});
        ${words.slice(0, carried).map((word, i) => `${word} = ${words[i + 2]};`).join("\n")}
        src += 16;
        dst += 16;
      }
    }` : "";
    return `
    function ${helper}(dst: usize, src: usize, blocks: u32): u32 {
      let remaining = blocks;
      ${fast}
      while (remaining--) {
        ${prefix}.write(dst, ${calculate(load)}, ${calculate(offset => load(offset + 8))});
        src += 16;
        dst += 16;
      }
      return blocks;
    }
  `;
}
export function streamWordMorphologyStages(fn, prefix, schedule, vector, lane, definitions, statement) {
    const result = [];
    for (const stream of wordStreamLoops(fn, 2, true)) {
        if (vector(stream.call) !== "store" || stream.call.typeArguments?.length)
            continue;
        const window = match(stream.call.args[1], stream.aliases, vector, lane);
        if (!window || window.src === stream.dst || !stream.cursors.includes(window.src))
            continue;
        const helper = `${prefix}MorphologyStages${definitions.length}`;
        const start = Math.min(...window.offsets);
        const fourByteStride = window.offsets.every(offset => (offset - start) % 4 === 0);
        const rolling = schedule === "rolling" || schedule === "wide" && fourByteStride;
        definitions.push(body(window, helper, prefix, rolling));
        result.push(wordStreamSetup(stream, [window.src], helper, statement, true));
    }
    return result;
}
