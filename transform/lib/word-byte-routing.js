import { BlockStatement, CallExpression, ExpressionStatement, FunctionDeclaration, IdentifierExpression, IntegerLiteralExpression, PropertyAccessExpression, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { genericLaneType, simpleType, walk } from "./source-tree.js";
import { byteReplication } from "./byte-map-chain.js";
const fullWord = 0xffffffffffffffffn;
const shuffleLaneWidths = new Map([
    ["i8x16", 1], ["i16x8", 2], ["i32x4", 4], ["i64x2", 8],
    ["f32x4", 4], ["f64x2", 8],
]);
export function shuffleLaneBytes(call, injected) {
    const member = call.expression;
    if (!(member instanceof PropertyAccessExpression) || !(member.expression instanceof IdentifierExpression) ||
        member.property.text !== "shuffle" || !injected.includes(member.expression.text))
        return;
    const namespace = member.expression.text;
    if (namespace === "v128")
        return Number(genericLaneType(call)?.slice(1)) / 8 || undefined;
    return call.typeArguments?.length ? undefined : shuffleLaneWidths.get(namespace);
}
export function addByteMove(moves, from, to, keep = 255) {
    const key = (from >> 3) * 16 + to - (from & 7) + 7;
    moves.set(key, (moves.get(key) ?? 0n) | (BigInt(keep) << BigInt(8 * (from & 7))));
}
function byteMoves(bytes, begin, end, origin, omitStart = -1, omitEnd = -1) {
    const moves = new Map();
    for (let i = begin; i < end; i++) {
        if (bytes[i] < 0 || (i >= omitStart && i < omitEnd))
            continue;
        addByteMove(moves, bytes[i], i - origin);
    }
    return moves;
}
function moveCost(moves) {
    let cost = Math.max(moves.size - 1, 0);
    for (const [key, mask] of moves)
        cost += Number(mask !== fullWord) + Number((key & 15) !== 7);
    return cost;
}
export function wordPermutationCost(lanes) {
    if (lanes.length !== 8 || new Set(lanes).size !== 8 ||
        lanes.some(lane => !Number.isInteger(lane) || lane < 0 || lane >= 8))
        return;
    return moveCost(byteMoves(lanes, 0, 8, 0));
}
function emitMoves(moves, words) {
    return [...moves].map(([key, mask]) => {
        const word = words[key >> 4], shift = ((key & 15) - 7) * 8;
        if (shift < 0)
            return `((${word} >> ${-shift}) & 0x${(mask >> BigInt(-shift)).toString(16)})`;
        const field = mask === fullWord ? word : `(${word} & 0x${mask.toString(16)})`;
        return shift ? `(${field} << ${shift})` : field;
    });
}
export function emitByteMapWord(bytes, start, words, prefix, foldReplication) {
    const lanes = bytes.slice(start, start + 8);
    const word = words[start >> 3];
    const active = (match) => lanes.every(({ source, keep }, i) => !keep || match(source - start, i));
    const pack = (field) => lanes.reduce((word, byte, i) => word | (BigInt(byte[field]) << BigInt(i * 8)), 0n);
    const mask = pack("keep"), flip = pack("flip");
    const literal = (value) => `u64(0x${value.toString(16)})`;
    if (mask === 0n)
        return literal(flip);
    let route;
    if (active((source, i) => source === i))
        route = word;
    else if (active((source, i) => source === (i ^ 3)))
        route = `${prefix}.reverse32Pair(${word})`;
    else {
        const channel = [0, 1, 2, 3].find(channel => active((source, i) => source === (i & 4) + channel));
        if (channel !== undefined) {
            const shifted = channel ? `(${word} >> ${channel * 8})` : word;
            const replication = foldReplication && byteReplication(bytes, start);
            if (replication && replication.repeated && replication.multiplier !== 0x01010101n) {
                route = `((${shifted} & 0x000000ff000000ff) * ${literal(replication.multiplier)})`;
                return flip === 0n ? route : `${route} ${mask & flip ? "^" : "|"} ${literal(flip)}`;
            }
            route = `((${shifted} & 0x000000ff000000ff) * 0x01010101)`;
        }
        else {
            const sameWord = lanes.every(({ source }) => source >= start && source < start + 8);
            const permutation = sameWord && permuteWordBytes(lanes.map(({ source }) => source - start), prefix, true);
            if (permutation)
                route = permutation(word);
            else {
                const moves = new Map();
                for (const [i, { source, keep }] of lanes.entries()) {
                    if (keep)
                        addByteMove(moves, source, i, keep);
                }
                route = emitMoves(moves, words).join(" | ");
                return flip === 0n ? route : `(${route}) ${mask & flip ? "^" : "|"} ${literal(flip)}`;
            }
        }
    }
    if (mask !== fullWord)
        route = `(${route}) & ${literal(mask)}`;
    return flip === 0n ? route : `(${route}) ${mask & flip ? "^" : "|"} ${literal(flip)}`;
}
export function permuteWordBytes(lanes, prefix, preferPacked) {
    if (lanes.length !== 8 || new Set(lanes).size !== 8 ||
        lanes.some(lane => !Number.isInteger(lane) || lane < 0 || lane >= 8))
        return;
    const moves = byteMoves(lanes, 0, 8, 0);
    const shifts = (word) => emitMoves(moves, [word]).join(" | ");
    if (!preferPacked)
        return shifts;
    const routed = packedByteRouting([...lanes, ...lanes.map(lane => lane + 8)], prefix);
    if (routed)
        return (word) => routed[0]([word]);
    const rotations = new Map();
    for (const [to, from] of lanes.entries()) {
        const shift = ((from - to) & 7) * 8;
        rotations.set(shift, (rotations.get(shift) ?? 0n) | (255n << BigInt(to * 8)));
    }
    const rotationCost = rotations.size - 1 + [...rotations].reduce((cost, [shift, mask]) => cost + Number(shift !== 0) + Number(mask !== fullWord), 0);
    const shiftCost = moveCost(moves);
    const maskText = (mask) => `u64(0x${mask.toString(16)})`;
    if (lanes.every((from, to) => lanes[from] === to)) {
        const deltas = new Map();
        for (const [to, from] of lanes.entries()) {
            if (from <= to)
                continue;
            const shift = (from - to) * 8;
            deltas.set(shift, (deltas.get(shift) ?? 0n) | (255n << BigInt(to * 8)));
        }
        if (deltas.size * 6 < Math.min(rotationCost, shiftCost))
            return (word) => [...deltas].reduce((value, [shift, mask]) => `${prefix}.exchangeWordFields(${value}, ${shift}, ${maskText(mask)})`, word);
    }
    if (rotationCost < shiftCost)
        return (word) => [...rotations].map(([shift, mask]) => {
            const value = shift ? `${prefix}.rotatePackedWord(${word}, ${shift})` : word;
            return mask === fullWord ? value : `(${value} & ${maskText(mask)})`;
        }).join(" | ");
    return shifts;
}
export function factorCrossWordShuffle(bytes) {
    const word = bytes[7] >> 3;
    if (word < 0 || word !== bytes[8] >> 3)
        return;
    let first = 7, end = 9;
    while (first > 0 && bytes[first - 1] >> 3 === word)
        --first;
    while (end < 16 && bytes[end] >> 3 === word)
        ++end;
    if (end - first > 8)
        return;
    const run = byteMoves(bytes, first, end, first);
    const loose = [byteMoves(bytes, 0, 8, 0, first, end), byteMoves(bytes, 8, 16, 8, first, end)];
    const original = moveCost(byteMoves(bytes, 0, 8, 0)) + moveCost(byteMoves(bytes, 8, 16, 8));
    const combined = moveCost(run) + 2 + loose.reduce((cost, moves) => cost + moveCost(moves) + Number(moves.size > 0), 0);
    if (combined >= original)
        return;
    return (words, fragment) => ({
        gather: emitMoves(run, words).join(" | "),
        halves: [
            [...emitMoves(loose[0], words), `(${fragment} << ${8 * first})`].join(" | "),
            [...emitMoves(loose[1], words), `(${fragment} >> ${8 * (8 - first)})`].join(" | "),
        ],
    });
}
export function packedByteRouting(bytes, prefix, multiply = false) {
    const halves = [];
    for (let start = 0; start < 16; start += 8) {
        const lanes = bytes.slice(start, start + 8);
        const [a, b] = lanes;
        if (a % 4 === 0 && b % 4 === 0 &&
            lanes.every((lane, i) => lane === (i & 1 ? b : a) + (i >> 1))) {
            const spread = (words, from) => `${prefix}.spreadBytes32(u32(${words[from >> 3]}${from & 4 ? " >> 32" : ""}))`;
            halves.push(words => `${spread(words, a)} | (${spread(words, b)} << 8)`);
            continue;
        }
        const gathered = [2, 4].find(stride => {
            const lanesPerWord = 8 / stride;
            return lanes.every((lane, i) => {
                const first = lanes[i - (i % lanesPerWord)];
                return first % 8 < stride && lane === first + (i % lanesPerWord) * stride;
            });
        });
        if (!gathered)
            return;
        const lanesPerWord = 8 / gathered;
        const groups = lanes.filter((_, i) => i % lanesPerWord === 0);
        halves.push(words => groups.map((from, index) => {
            const shift = (from & 7) * 8;
            const word = words[from >> 3];
            const field = shift ? `${word} >> ${shift}` : word;
            const mask = 0x000000ff000000ffn << BigInt(shift);
            const scale = shift ? "0x1000001" : "0x100000100";
            const drop = shift ? 24 + shift : 32;
            const pack = gathered === 2 ? `u64(${prefix}.gatherEvenBytes(${field}))` :
                multiply ? `(((${word} & u64(0x${mask.toString(16)})) * u64(${scale})) >> ${drop})` :
                    `((${field}) & 0xff) | (((${field}) >> 24) & 0xff00)`;
            const place = index * lanesPerWord * 8;
            return place ? `((${pack}) << ${place})` : pack;
        }).join(" | "));
    }
    return halves;
}
const stereoLaneTypes = new Map([["i8x16", "i8"], ["i16x8", "i16"]]);
export function fuseStereoStores(fn, injected, vector, helper, parse, halfwordsOnly = false) {
    const fused = { bytes: false, halfwords: false };
    if (!(fn.body instanceof BlockStatement))
        return fused;
    const pointers = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "usize")).map(p => p.name.text));
    const uses = new Map();
    let nested = false;
    walk(fn.body, node => {
        if (node instanceof FunctionDeclaration)
            nested = true;
        if (node instanceof VariableStatement)
            for (const decl of node.declarations)
                pointers.delete(decl.name.text);
        if (node instanceof IdentifierExpression)
            uses.set(node.text, (uses.get(node.text) ?? 0) + 1);
    });
    if (nested)
        return fused;
    const pointer = (expr) => expr instanceof IdentifierExpression && pointers.has(expr.text);
    const single = (stmt) => stmt instanceof VariableStatement && stmt.declarations.length === 1
        ? stmt.declarations[0] : undefined;
    const read = (decl) => {
        if (!decl)
            return;
        const load = decl.initializer;
        if (!(decl.flags & 8) || (decl.type && !simpleType(decl.type, "v128")) ||
            uses.get(decl.name.text) !== 3 || !(load instanceof CallExpression) ||
            vector(load) !== "load" || load.args.length < 1 || load.args.length > 2 ||
            !pointer(load.args[0]))
            return;
        const immediate = load.args[1];
        const offset = immediate instanceof IntegerLiteralExpression ? i64_to_f64(immediate.value) : immediate ? -1 : 0;
        if (offset !== 0 && offset !== 16)
            return;
        return { name: decl.name.text, ptr: load.args[0], shifted: offset === 16 };
    };
    const write = (stmt, first, second) => {
        const store = stmt instanceof ExpressionStatement ? stmt.expression : undefined;
        if (!(store instanceof CallExpression) || vector(store) !== "store" ||
            store.args.length !== 2 || !pointer(store.args[0]))
            return;
        const shuffle = store.args[1];
        if (!(shuffle instanceof CallExpression) ||
            !(shuffle.expression instanceof PropertyAccessExpression) || shuffle.expression.property.text !== "shuffle" ||
            !(shuffle.expression.expression instanceof IdentifierExpression))
            return;
        const ns = shuffle.expression.expression.text;
        if (!injected.includes(ns))
            return;
        const laneType = ns === "v128" ? genericLaneType(shuffle) :
            !shuffle.typeArguments?.length ? stereoLaneTypes.get(ns) : undefined;
        if (laneType !== "i8" && laneType !== "u8" && laneType !== "i16" && laneType !== "u16")
            return;
        const halfwords = laneType.endsWith("16");
        if (shuffle.args.length !== (halfwords ? 10 : 18))
            return;
        const [a, b, ...lanes] = shuffle.args;
        if (!(a instanceof IdentifierExpression) || a.text !== first ||
            !(b instanceof IdentifierExpression) || b.text !== second ||
            !(lanes[0] instanceof IntegerLiteralExpression))
            return;
        const parity = i64_to_f64(lanes[0].value);
        if ((parity !== 0 && parity !== 1) ||
            !lanes.every((lane, index) => lane instanceof IntegerLiteralExpression &&
                i64_to_f64(lane.value) === index * 2 + parity))
            return;
        return { ptr: store.args[0], parity, halfwords, laneScratch: ns !== "v128" };
    };
    walk(fn.body, node => {
        if (!(node instanceof BlockStatement))
            return;
        const { statements } = node;
        for (let index = 0; index + 2 < statements.length; ++index) {
            const start = statements[index];
            const pair = start instanceof VariableStatement && start.declarations.length === 2 ? start.declarations : undefined;
            const store = index + (pair ? 1 : 2);
            if (store + 1 >= statements.length)
                break;
            const a = read(pair?.[0] ?? single(start));
            const b = read(pair?.[1] ?? single(statements[index + 1]));
            if (!a || !b || a.name === b.name)
                continue;
            const first = write(statements[store], a.name, b.name);
            const second = write(statements[store + 1], a.name, b.name);
            if (!first || !second || first.parity === second.parity || first.halfwords !== second.halfwords)
                continue;
            if (halfwordsOnly && !first.halfwords)
                continue;
            if (!first.halfwords && (a.shifted || b.shifted))
                continue;
            const mode = first.halfwords ? "halfwords" : "bytes";
            const loads = first.halfwords ? `, ${a.shifted}, ${b.shifted}` : "";
            const replacement = parse(`${helper}${first.halfwords ? "16" : ""}(0, 0, 0, 0, ` +
                `${first.parity === 1}, ${first.laneScratch}, ${second.laneScratch}${loads});`);
            const call = replacement.expression;
            call.args.splice(0, 4, first.ptr, second.ptr, a.ptr, b.ptr);
            statements.splice(index, store + 2 - index, replacement);
            fused[mode] = true;
        }
    });
    return fused;
}
