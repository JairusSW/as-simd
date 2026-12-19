import { AssertionExpression, BinaryExpression, BlockStatement, ForStatement, CallExpression, DeclarationStatement, DoStatement, ExpressionStatement, FunctionDeclaration, IntegerLiteralExpression, FloatLiteralExpression, IdentifierExpression, ImportStatement, ParameterNode, NamedTypeNode, ParenthesizedExpression, ReturnStatement, Node, PropertyAccessExpression, TernaryExpression, VariableDeclaration, VariableStatement, UnaryPrefixExpression, WhileStatement, } from "assemblyscript/dist/assemblyscript.js";
import { crossSignSaturationEnabled, integerProductFactoring, laneEqualityMode, maskedRecordSchedule, packedArithmeticSchedule, portableSaturationDefaults, sampledEqualityEnabled, simdTarget, targetScheduleEnabled, wordProfileEnabled, wordScratchMode } from "./target.js";
import { equalityLaneBits } from "./vector-equality.js";
import { wordReduction } from "./word-reduction.js";
import { lowerWordByteCounts } from "./word-byte-count.js";
import { boundedPredicateCounters } from "./word-counter-bound.js";
import { foldWordHorizontalSums } from "./word-horizontal-locals.js";
import { wordLanes } from "./word-lanes.js";
import { emitWordIntegerAffine, emitWordIntegerProduct, packedProductScale, wordIntegerAffine, wordIntegerProductSum, wordProductScale } from "./word-integer-affine.js";
import { foldWordNarrowing, packedQuarter, wordRepairedCompare } from "./word-narrow.js";
import { packedAdd32 } from "./packed-add.js";
import { FloatWords, floatOperation, hasFloatArithmetic } from "./float-words.js";
import { floatNarrowPack } from "./word-float-narrow.js";
import { fuseWordMaps, wordFor, wordMapCounts, wordMapOffset } from "./word-map-fusion.js";
import { constantByteDot, narrowedByteDot, packedByteDotHalf, pairedByteDotInputs } from "./word-byte-dot.js";
import { boundedHalfwordDot, halfwordCoefficients, halfwordDotWeights, packedBoundedDot, packedHalfwordDot, signedDotLiteral, } from "./word-halfword-dot.js";
import { lowerWordLocals, separateShadowedVectors, } from "./word-locals.js";
import { genericLaneType, simpleType, walk } from "./source-tree.js";
import { wordEqualityHelpers, wordHelpers } from "./word-helpers.js";
import { wordRange, wordRangeOrLane } from "./word-range.js";
import { wordSumThreshold } from "./word-sum-threshold.js";
import { selectedMaskPredicate, wordMaskPredicateHalf } from "./word-mask-predicate.js";
import { wordLaneEquality } from "./word-lane-equality.js";
import { horizontalWordSum, scalarReadBuiltins, widenedWordSumInput, wordLaneInsert, wordLaneMemory, wordLaneRead } from "./word-scalar-reads.js";
import { exposeWordPopcountChains, groupedWordPopcount } from "./word-popcount-chain.js";
import { addByteMove, factorCrossWordShuffle, fuseStereoStores, packedByteRouting } from "./word-byte-routing.js";
import { qualifiedPairedWindow, selectedChannelWindow, streamIndexedWordWindows, streamRowWordWindows, streamWordGradients, streamWordWindows } from "./word-window-stream.js";
import { saturationSchedules, streamIndexedWordSaturation, streamWordSaturation } from "./word-saturation-stream.js";
import { foldWordExtremaThresholds, foldWordSaturatedThresholds, foldWordSelectedLabelThresholds, wordBiasLiteral } from "./word-saturated-threshold.js";
import { foldWordSaturatedBiases } from "./word-saturated-bias.js";
import { fuseWordBiasMaps } from "./word-bias-map.js";
import { resolveWordLocals, wordStreamName } from "./word-stream-loop.js";
import { streamWordExtrema, wordExtremaHelpers } from "./word-horizontal-extrema.js";
import { lowerWordFloatDot } from "./word-float-dot.js";
import { streamBinaryMorphology, streamRuntimeWordMorphology } from "./word-binary-morphology.js";
import { streamWordMorphologyStages } from "./word-morphology-stages.js";
import { streamWordRoundedMasks } from "./word-rounded-mask.js";
import { streamWordBoxes } from "./word-box-stream.js";
import { streamWordUnary } from "./word-unary-stream.js";
import { channelLabelWord, wordChannelLabel } from "./word-channel-label.js";
import { fuseWordByteMaps } from "./word-byte-map-chain.js";
import { foldWordNibblePopcounts, packedNibbleLookup, planNibbleLookup } from "./word-nibble-lookup.js";
import { globalWordSplats } from "./word-global-splats.js";
const memoryNames = new Set(["load", "store", "memory", "ASC_FEATURE_THREADS"]);
const streamMemoryNames = new Set([...memoryNames, "sizeof", "bool", "usize", "u32", "u64"]);
const streamLaneNames = new Set([...streamMemoryNames, "i8", "u8", "i16", "u16", "i32", "ASC_FEATURE_THREADS"]);
const floatDotNames = new Set(["f32", "f64", "ASC_FEATURE_THREADS"]);
const roundedMaskNames = new Set([...streamLaneNames, "v128", "f32x4", "f64x2", "f32", "f64",
    "abs", "ceil", "floor", "trunc", "nearest"]);
const nontrappingMapLane = /^(?:(?:splat|add|sub|add_sat|sub_sat|mul|avgr|abs|neg|min|max|eq|ne|lt|le|gt|ge|narrow|extend_low|extend_high)<|div<f(?:32|64)>)/;
const operations = new Map([
    ["not", 1],
    ["or", 2],
    ["xor", 2],
    ["and", 2],
    ["andnot", 2],
    ["bitselect", 3],
]);
function combine(op, values) {
    const [a, b, mask] = values;
    switch (op) {
        case "and":
            return a + " & " + b;
        case "or":
            return a + " | " + b;
        case "xor":
            return a + " ^ " + b;
        case "andnot":
            return a + " & ~" + b;
        case "not":
            return "~" + a;
        case "bitselect":
            return "(" + a + " & " + mask + ") | (" + b + " & ~" + mask + ")";
        default:
            throw Error("unexpected word operation " + op);
    }
}
function counterPredicate(expr, width, lane, depth = 3) {
    if (!(expr instanceof CallExpression))
        return;
    const compare = /^(eq|ne|lt|le|gt|ge)<([iu])(8|16|32)>$/.exec(lane(expr)?.[0] ?? "");
    if (compare && compare[3] === width && expr.args.length === 2)
        return { relation: compare[1], type: compare[2] + width, operands: expr.args };
    const op = operation(expr);
    if (!depth || !op || !["and", "or", "xor", "andnot", "not"].includes(op) || operations.get(op) !== expr.args.length)
        return;
    const children = [];
    for (const arg of expr.args) {
        const child = counterPredicate(arg, width, lane, depth - 1);
        if (!child)
            return;
        children.push(child);
    }
    return { operation: op, children };
}
function counterUpdate(call, lane) {
    const update = /^(add|sub)<[iu](8|16|32)>$/.exec(lane(call)?.[0] ?? "");
    if (!update || call.args.length !== 2)
        return;
    const [left, right] = call.args;
    const width = update[2];
    const increment = update[1] === "sub";
    const onRight = counterPredicate(right, width, lane);
    if (onRight)
        return { width, increment, predicate: onRight, value: left, predicateFirst: false };
    const onLeft = !increment && counterPredicate(left, width, lane);
    if (onLeft)
        return { width, increment, predicate: onLeft, value: right, predicateFirst: true };
    return undefined;
}
function operation(expr) {
    if (!(expr instanceof CallExpression) || expr.typeArguments?.length)
        return;
    const property = expr.expression;
    if (property instanceof PropertyAccessExpression &&
        property.expression instanceof IdentifierExpression &&
        property.expression.text === "v128")
        return property.property.text;
    return undefined;
}
function splitConditionalWordStores(fn, prefix, lane, helpers) {
    let addresses = 0;
    const vectorCall = (expr) => {
        if (!(expr instanceof CallExpression))
            return false;
        const op = operation(expr);
        return op === "load" || operations.has(op ?? "") || !!lane(expr) ||
            (expr.expression instanceof IdentifierExpression && !!helpers?.has(expr.expression.text));
    };
    walk(fn.body, node => {
        if (!(node instanceof BlockStatement))
            return;
        for (const [index, statement] of node.statements.entries()) {
            if (!(statement instanceof ExpressionStatement) || !(statement.expression instanceof CallExpression))
                continue;
            const call = statement.expression;
            const [address, value, offset] = call.args;
            if (operation(call) !== "store" || call.args.length > 3 ||
                (offset && !(offset instanceof IntegerLiteralExpression)) ||
                !(value instanceof TernaryExpression) || !vectorCall(value.ifThen) || !vectorCall(value.ifElse))
                continue;
            const range = statement.range;
            const id = (name) => Node.createIdentifierExpression(name, range);
            const local = prefix + "StoreAddress" + addresses++;
            const type = Node.createNamedType(Node.createSimpleTypeName("usize", range), null, false, range);
            const capture = Node.createVariableStatement(null, [
                Node.createVariableDeclaration(id(local), null, 8, type, address, range),
            ], range);
            const store = (branch) => Node.createExpressionStatement(Node.createCallExpression(Node.createPropertyAccessExpression(id("v128"), id("store"), range), null, [id(local), branch, ...(offset ? [Node.createIntegerLiteralExpression(offset.value, offset.range)] : [])], range));
            node.statements[index] = Node.createBlockStatement([
                capture, Node.createIfStatement(value.condition, store(value.ifThen), store(value.ifElse), value.range),
            ], range);
        }
    });
}
function wordLoadConstructor(expr) {
    const target = expr.expression;
    if (!(target instanceof PropertyAccessExpression) || !(target.expression instanceof IdentifierExpression) ||
        target.expression.text !== "v128" || expr.args.length < 1 || expr.args.length > 3 ||
        expr.args.slice(1).some(arg => !(arg instanceof IntegerLiteralExpression)))
        return;
    const name = target.property.text;
    if (!expr.typeArguments?.length) {
        if (!/^load(?:8x8_[su]|16x4_[su]|32x2_[su]|(?:8|16|32|64)_splat|(?:32|64)_zero)$/.test(name))
            return;
        const extend = /^load(?:8x8|16x4|32x2)_/.test(name);
        const bytes = name === "load8x8_s" ? "i8" : name === "load8x8_u" ? "u8" : undefined;
        return { method: name, immediateType: extend ? "u32" : "usize", bytes };
    }
    const type = genericLaneType(expr);
    if (!type || !/^load_(?:ext|splat|zero)$/.test(name) ||
        name === "load_ext" && !/^[iu](?:8|16|32)$/.test(type) ||
        name === "load_zero" && !/^(?:[iu](?:32|64)|f(?:32|64))$/.test(type))
        return;
    const bytes = name === "load_ext" && /^[iu]8$/.test(type) ? type : undefined;
    return { method: `${name}<${type}>`, immediateType: "usize", bytes };
}
const genericLanes = new Map([...wordLanes.values()].map((spec) => [spec[0], spec]));
const signIndependentIntegerOps = new Set(["add", "sub", "mul", "neg", "eq", "ne", "popcnt"]);
function laneOperation(expr, injected, unsignedSplats = false) {
    const member = expr.expression;
    if (!(member instanceof PropertyAccessExpression) ||
        !(member.expression instanceof IdentifierExpression))
        return;
    const ns = member.expression.text;
    if (!injected.includes(ns))
        return;
    if (!expr.typeArguments?.length)
        return wordLanes.get(ns + "." + member.property.text);
    const type = expr.typeArguments[0];
    if (ns !== "v128" ||
        expr.typeArguments.length !== 1 ||
        !(type instanceof NamedTypeNode) ||
        !simpleType(type, type.name.identifier.text))
        return;
    const scalar = type.name.identifier.text;
    const op = member.property.text;
    const method = op + "<" + scalar + ">";
    if (/^u(?:8|16|32|64)$/.test(scalar)) {
        if (process.env["AS_SIMD_WORD_UNSIGNED_GENERICS"] !== "0") {
            if (op === "splat")
                return [method, 1, scalar];
            if (op === "abs")
                return [method, 1, ""];
            if (signIndependentIntegerOps.has(op))
                return genericLanes.get(`${op}<i${scalar.slice(1)}>`);
        }
        if (unsignedSplats && op === "splat" && scalar !== "u64")
            return [method, 1, scalar];
    }
    return genericLanes.get(method);
}
function wordShift(expr, injected) {
    const member = expr.expression;
    if (!(member instanceof PropertyAccessExpression) ||
        !(member.expression instanceof IdentifierExpression) ||
        !injected.includes(member.expression.text) || expr.args.length !== 2)
        return;
    const ns = member.expression.text;
    const op = member.property.text;
    if (ns === "v128") {
        const type = genericLaneType(expr);
        if (type && /^[iu]/.test(type) && (op === "shl" || op === "shr"))
            return op + "<" + type + ">";
    }
    else if (!expr.typeArguments?.length && /^i(?:8x16|16x8|32x4|64x2)$/.test(ns)) {
        const bits = ns.slice(1).split("x")[0];
        if (op === "shl")
            return "shl<i" + bits + ">";
        if (op === "shr_s")
            return "shr<i" + bits + ">";
        if (op === "shr_u")
            return "shr<u" + bits + ">";
    }
    return undefined;
}
function reduction(expr, injected) {
    const member = expr.expression;
    if (!(member instanceof PropertyAccessExpression) ||
        !(member.expression instanceof IdentifierExpression) ||
        expr.args.length !== 1)
        return;
    const ns = member.expression.text, op = member.property.text;
    if (!injected.includes(ns))
        return;
    if (op === "any_true" && ns === "v128" && !expr.typeArguments?.length)
        return op;
    if (op !== "bitmask" && op !== "all_true")
        return;
    if (ns === "v128") {
        const type = expr.typeArguments?.[0];
        if (expr.typeArguments?.length === 1 &&
            type instanceof NamedTypeNode &&
            /^[iu](8|16|32|64)$/.test(type.name.identifier.text) &&
            simpleType(type, type.name.identifier.text))
            return op + "<" + type.name.identifier.text + ">";
    }
    else if (!expr.typeArguments?.length &&
        /^i(8x16|16x8|32x4|64x2)$/.test(ns)) {
        return op + "<" + ns.split("x")[0] + ">";
    }
    return undefined;
}
function fullIntegerComparison(test, injected, lane, includeSampled, includeWhole = true) {
    if (test.operator !== 76 && test.operator !== 77)
        return;
    const constantOnLeft = test.left instanceof IntegerLiteralExpression;
    const literal = constantOnLeft ? test.left : test.right;
    const gather = constantOnLeft ? test.right : test.left;
    if (!(literal instanceof IntegerLiteralExpression) || !(gather instanceof CallExpression))
        return;
    const width = Number(/^bitmask<[iu](8|16|32|64)>$/.exec(reduction(gather, injected) ?? "")?.[1]);
    if (!width || i64_to_f64(literal.value) !== (1 << (128 / width)) - 1)
        return;
    const predicate = gather.args[0];
    if (!(predicate instanceof CallExpression) || predicate.args.length !== 2)
        return;
    const lanes = Number(/^eq<[iu](8|16|32|64)>$/.exec(lane(predicate)?.[0] ?? "")?.[1]);
    if (!lanes || !(lanes < width ? includeSampled : includeWhole))
        return;
    return { gather, operands: predicate.args, constantOnLeft, bits: equalityLaneBits(lanes, width) };
}
function selectedWordMasks(body, injected) {
    const tests = new Map();
    const unwrap = (value) => value instanceof ParenthesizedExpression ? unwrap(value.expression) : value;
    const literal = (value) => value instanceof IntegerLiteralExpression ? i64_to_f64(value.value) : undefined;
    walk(body, test => {
        if (!(test instanceof BinaryExpression) ||
            (test.operator !== 76 && test.operator !== 77))
            return;
        const left = unwrap(test.left), right = unwrap(test.right);
        const constant = literal(right);
        const pattern = constant ?? literal(left);
        const selection = constant === undefined ? right : left;
        if (pattern === undefined || !(selection instanceof BinaryExpression) || selection.operator !== 92)
            return;
        const a = unwrap(selection.left), b = unwrap(selection.right);
        const rightBits = literal(b);
        const bits = rightBits ?? literal(a);
        const gather = rightBits === undefined ? b : a;
        if (bits === undefined || bits < -2147483648 || bits > 4294967295 || !(gather instanceof CallExpression))
            return;
        const width = Number(/^bitmask<[iu](8|16|32|64)>$/.exec(reduction(gather, injected) ?? "")?.[1]);
        if (!width)
            return;
        const selected = bits & ((1 << (128 / width)) - 1);
        if (!selected || pattern < 0 || pattern > selected || (pattern & selected) !== pattern)
            return;
        const expand = (lanes) => {
            const halves = [0n, 0n];
            for (let lane = 0; lane < 128 / width; lane++) {
                if (!(lanes & (1 << lane)))
                    continue;
                const sign = (lane + 1) * width - 1;
                halves[sign >> 6] |= 1n << BigInt(sign & 63);
            }
            return halves;
        };
        tests.set(gather, { width, keep: expand(selected), expected: expand(pattern), pattern, changedBit: selected & -selected });
    });
    return tests;
}
function integerLaneLiteral(value, type) {
    return value instanceof IntegerLiteralExpression ||
        (value instanceof UnaryPrefixExpression && value.operator === 82 &&
            value.operand instanceof IntegerLiteralExpression) ||
        (value instanceof PropertyAccessExpression && value.expression instanceof IdentifierExpression &&
            value.expression.text === type && (value.property.text === "MIN_VALUE" || value.property.text === "MAX_VALUE"));
}
function wordMaskResult(test, word, fused) {
    const literal = (bits) => `u64(0x${bits.toString(16)})`;
    const [lo, hi] = [word + "lo", word + "hi"];
    const difference = (half, pattern) => pattern ? `(${half} ^ ${literal(pattern)})` : half;
    const masked = (half, i) => test.keep[i] ? `(${difference(half, test.expected[i])} & ${literal(test.keep[i])})` : "0";
    const shared = test.keep[0] === test.keep[1] && test.expected[0] === test.expected[1];
    const mismatch = shared
        ? `((${difference(lo, test.expected[0])} | ${difference(hi, test.expected[1])}) & ${literal(test.keep[0])})`
        : `(${masked(lo, 0)} | ${masked(hi, 1)})`;
    const matches = fused && shared && test.keep[0] === test.expected[0]
        ? `((${lo} & ${hi}) & ${literal(test.keep[0])}) == ${literal(test.keep[0])}`
        : `${mismatch} == 0`;
    return `(${matches} ? ${test.pattern} : ${test.pattern ^ test.changedBit})`;
}
const shuffleScratch = (width) => width === 8 ? "remember_i8x16_high" : width === 16 ? "remember_i16x8_high" : "remember";
function shuffleWords(expr, injected, vectors, reverse, routing, share = false, liveBytes = 0xffff) {
    const member = expr.expression;
    if (!(member instanceof PropertyAccessExpression) ||
        member.property.text !== "shuffle" ||
        !(member.expression instanceof IdentifierExpression) ||
        !injected.includes(member.expression.text))
        return;
    const ns = member.expression.text;
    let count;
    if (ns === "v128") {
        const type = genericLaneType(expr);
        if (type)
            count = 128 / Number(type.slice(1));
    }
    else if (!expr.typeArguments?.length) {
        count = { i8x16: 16, i16x8: 8, i32x4: 4, i64x2: 2, f32x4: 4, f64x2: 2 }[ns];
    }
    if (!count || expr.args.length !== count + 2)
        return;
    const [a, b] = expr.args;
    if (!(a instanceof IdentifierExpression) ||
        !(b instanceof IdentifierExpression) ||
        (vectors && (!vectors.has(a.text) || !vectors.has(b.text))))
        return;
    const bytes = 16 / count;
    const groups = [new Map(), new Map()];
    const rotateWords = process.env["AS_SIMD_WORD_SHUFFLE_ROTATES"] !== "0";
    const sources = [];
    for (let i = 0; i < count; i++) {
        const lane = expr.args[i + 2];
        if (!(lane instanceof IntegerLiteralExpression))
            return;
        let src = i64_to_f64(lane.value);
        if (src < 0 || src >= 2 * count)
            return;
        if (a.text === b.text)
            src %= count;
        for (let j = 0; j < bytes; j++) {
            const from = src * bytes + j, to = i * bytes + j;
            const live = (liveBytes & (1 << to)) !== 0;
            if (reverse || routing || rotateWords || share)
                sources.push(live ? from : -1);
            if (live)
                addByteMove(groups[to >> 3], from, to % 8);
        }
    }
    const complex = groups.some(g => g.size > 4);
    if (routing && complex && liveBytes === 0xffff) {
        const routes = packedByteRouting(sources, routing.prefix, routing.multiply);
        if (routes) {
            const result = words => routes.map(route => route(words));
            if (ns === "i8x16")
                result.laneScratch = 8;
            result.byteRouting = true;
            return result;
        }
    }
    if (reverse && liveBytes === 0xffff) {
        const startOfReverse = (at, size) => {
            const start = sources[at] - (size - 1);
            if (start < 0 || start % size !== 0)
                return undefined;
            for (let byte = 1; byte < size; byte++)
                if (sources[at + byte] !== sources[at] - byte)
                    return undefined;
            return start;
        };
        const halves = [0, 8].map(at => {
            const whole = startOfReverse(at, 8);
            if (whole !== undefined)
                return (words) => `${reverse.prefix}.${reverse.mode === "stages" ? "exchangeByteWord" : "reverse64"}(${words[whole >> 3]})`;
            const low = startOfReverse(at, 4), high = startOfReverse(at + 4, 4);
            if (low === undefined || high === undefined)
                return undefined;
            if (reverse.mode !== "lanes" && low % 8 === 0 && high === low + 4)
                return (words) => `${reverse.prefix}.${reverse.mode === "stages" ? "exchangeBytePairs" : "reverse32Pair"}(${words[low >> 3]})`;
            const lane = (words, from) => `u64(${reverse.prefix}.reverse32(u32(${words[from >> 3]}${from % 8 ? " >> 32" : ""})))`;
            return (words) => `${lane(words, low)} | (${lane(words, high)} << 32)`;
        });
        if (halves.every(half => half !== undefined)) {
            const result = words => halves.map(half => half(words));
            if (complex && ns === "i8x16")
                result.laneScratch = 8;
            return result;
        }
    }
    if (complex)
        return;
    const rotations = rotateWords && liveBytes === 0xffff ? [0, 8].map(at => {
        const base = sources[at] & ~7;
        const distance = sources[at] & 7;
        if (distance === 0)
            return undefined;
        for (let byte = 1; byte < 8; byte++)
            if (sources[at + byte] !== base + ((byte + distance) & 7))
                return undefined;
        return { word: base >> 3, bits: distance * 8 };
    }) : [];
    const result = words => groups.map((g, half) => {
        const rotation = rotations[half];
        if (rotation)
            return `i64.rotr(${words[rotation.word]}, ${rotation.bits})`;
        return Array.from(g, ([key, mask]) => {
            const word = words[key >> 4], shift = ((key % 16) - 7) * 8;
            const v = mask === 0xffffffffffffffffn
                ? word
                : "(" + word + " & 0x" + mask.toString(16) + ")";
            return shift
                ? "(" + v + (shift < 0 ? " >> " : " << ") + Math.abs(shift) + ")"
                : v;
        }).join(" | ") || "0";
    });
    if (ns === "i16x8")
        result.laneScratch = 16;
    if (share && !rotations.some(Boolean))
        result.shared = factorCrossWordShuffle(sources);
    return result;
}
function rotateWord32(right) {
    return (words) => words.slice(0, 2).map(word => `u64(u32(i32.rotr(i32(${word}), ${right}))) | (u64(u32(i32.rotr(i32(${word} >> 32), ${right}))) << 32)`);
}
function unaryWordPermutation(expr, arg, injected, rotate32) {
    const isArg = (node) => node instanceof IdentifierExpression && node.text === arg;
    if (isArg(expr.args[0]) && isArg(expr.args[1])) {
        const shuffle = shuffleWords(expr, injected);
        if (shuffle) {
            const lanes = expr.args.length - 2;
            if (rotate32 && (lanes === 8 || lanes === 16)) {
                const group = lanes / 4;
                const index = (lane) => i64_to_f64(expr.args[lane + 2].value) % lanes;
                const first = index(0);
                if (first > 0 && first < group && expr.args.slice(2).every((_, lane) => index(lane) === lane - lane % group + (lane + first) % group)) {
                    const rotate = rotateWord32(first * 128 / lanes);
                    rotate.laneScratch = shuffle.laneScratch;
                    return rotate;
                }
            }
            return shuffle;
        }
    }
    if (operation(expr) !== "or" || expr.args.length !== 2)
        return undefined;
    const [first, second] = expr.args;
    if (!(first instanceof CallExpression) || !(second instanceof CallExpression))
        return undefined;
    const [left, right] = wordShift(first, injected)?.startsWith("shl") ? [first, second] : [second, first];
    const shl = wordShift(left, injected)?.match(/^shl<[iu](8|16|32|64)>$/);
    if (!shl || wordShift(right, injected) !== "shr<u" + shl[1] + ">" ||
        !isArg(left.args[0]) || !isArg(right.args[0]))
        return undefined;
    const [a, b] = [left.args[1], right.args[1]];
    if (!(a instanceof IntegerLiteralExpression) || !(b instanceof IntegerLiteralExpression))
        return undefined;
    const width = Number(shl[1]);
    const l = i64_to_f64(a.value), r = i64_to_f64(b.value);
    if (l <= 0 || l >= width || l + r !== width)
        return undefined;
    if (rotate32 && width === 32)
        return rotateWord32(r);
    const lane = (1n << BigInt(width)) - 1n;
    const replicate = 0xffffffffffffffffn / lane;
    const mask = (shift) => "0x" + ((lane >> BigInt(shift)) * replicate).toString(16);
    return (words) => words.slice(0, 2).map(word => `((${word} & ${mask(l)}) << ${l}) | ((${word} >> ${r}) & ${mask(r)})`);
}
function pureAddress(expr, pointers, scaledIndices) {
    if (expr instanceof IdentifierExpression) {
        return (pointers.get(expr.text)?.some(scope => expr.range.start >= scope.range.start && expr.range.end <= scope.range.end) ?? false) ||
            (scaledIndices?.get(expr.text)?.some(({ loop, byteStride }) => byteStride &&
                expr.range.start >= loop.range.start && expr.range.end <= loop.range.end) ?? false);
    }
    if (expr instanceof IntegerLiteralExpression)
        return true;
    if (scaledIndices) {
        for (const [index, scopes] of scaledIndices) {
            if (scopes.some(({ loop, byteStride }) => !byteStride &&
                expr.range.start >= loop.range.start && expr.range.end <= loop.range.end) &&
                [4, 5, 6].some(shift => wordMapOffset(expr, index, shift)))
                return true;
        }
    }
    return (expr instanceof BinaryExpression &&
        (expr.operator === 81 || expr.operator === 82) &&
        pureAddress(expr.left, pointers, scaledIndices) &&
        pureAddress(expr.right, pointers, scaledIndices));
}
function pointerInitializer(expr) {
    if (expr instanceof BinaryExpression && expr.operator === 89 &&
        expr.right instanceof IntegerLiteralExpression)
        expr = expr.left;
    return expr instanceof CallExpression && expr.expression instanceof IdentifierExpression &&
        expr.expression.text === "usize" && !expr.typeArguments?.length && expr.args.length === 1;
}
function windowOffsets(loads, pointer = wordStreamName) {
    let name;
    const offsets = [];
    for (const load of loads) {
        if (!(load instanceof CallExpression) || operation(load) !== "load" || load.typeArguments?.length ||
            load.args.length < 1 || load.args.length > 2)
            return;
        const [ptr, literal] = load.args;
        const base = pointer(ptr);
        if (!base || (name && name !== base))
            return;
        if (literal && !(literal instanceof IntegerLiteralExpression))
            return;
        const offset = literal ? i64_to_f64(literal.value) : 0;
        if (offset < 0 || offset > 0xfffffff7)
            return;
        name = base;
        offsets.push(offset);
    }
    return name === undefined ? undefined : { source: name, offsets };
}
function wordWindow(expr, injected) {
    if (!(expr instanceof CallExpression) || expr.args.length !== 2)
        return;
    const method = laneOperation(expr, injected)?.[0] ?? operation(expr);
    if (!method || !["max<u8>", "min<u8>", "and", "or", "xor"].includes(method))
        return;
    const [first, last] = expr.args;
    if (!(first instanceof CallExpression) || first.args.length !== 2 ||
        (laneOperation(first, injected)?.[0] ?? operation(first)) !== method)
        return;
    const window = windowOffsets([...first.args, last]);
    if (!window)
        return;
    const [start, middle, end] = window.offsets;
    if (start >= middle || middle >= end || end - start >= 8)
        return;
    return { method, start, middle, end };
}
function windowExtrema(expr, injected, maxLoads, maxDepth, resolve = (value) => value) {
    const root = resolve(expr);
    if (!(root instanceof CallExpression))
        return;
    const method = laneOperation(root, injected)?.[0];
    const match = method && /^(min|max)<([iu](8|16|32))>$/.exec(method);
    if (!match)
        return;
    const [, op, lane, bits] = match;
    const loads = [];
    function flatten(input, depth) {
        const term = resolve(input);
        if (!(term instanceof CallExpression) || loads.length >= maxLoads || depth > maxDepth)
            return false;
        if (operation(term) === "load") {
            loads.push(term);
            return true;
        }
        return term.args.length === 2 && laneOperation(term, injected)?.[0] === method &&
            term.args.every(input => flatten(input, depth + 1));
    }
    if (!flatten(expr, 0))
        return;
    return { lane, laneBytes: Number(bits) / 8, max: op === "max", loads };
}
function widerWordWindow(expr, injected, minTaps = 5, resolve, pointer, strided = process.env["AS_SIMD_WORD_STRIDED_WINDOWS"] === "1") {
    const extrema = windowExtrema(expr, injected, 9, 8, resolve);
    if (!extrema || extrema.loads.length < minTaps)
        return;
    const { lane, laneBytes, max, loads } = extrema;
    const window = windowOffsets(loads, pointer);
    if (!window)
        return;
    const { source, offsets } = window;
    offsets.sort((a, b) => a - b);
    const start = offsets[0];
    const tapStride = offsets[1] - start;
    if (tapStride !== laneBytes && (!strided || tapStride <= 0 || tapStride % laneBytes ||
        (offsets.length - 1) * tapStride > 16))
        return;
    if (offsets.some((offset, i) => offset !== start + i * tapStride))
        return;
    return { source, lane, laneBytes, tapStride, max, start, taps: offsets.length };
}
function rectangularWordWindow(extrema, gradient = false) {
    const { lane, laneBytes, max, loads } = extrema;
    const groups = new Map();
    for (const load of loads) {
        const address = windowOffsets([load]);
        if (!address)
            return;
        const offsets = groups.get(address.source) ?? [];
        offsets.push(address.offsets[0]);
        groups.set(address.source, offsets);
    }
    const rows = [...groups.keys()];
    if (rows.length < (gradient ? 1 : 2) || rows.length > 5)
        return;
    const first = groups.get(rows[0]);
    const taps = first.length;
    if (taps < 3 || taps > 9)
        return;
    first.sort((a, b) => a - b);
    const start = first[0];
    const tapStride = gradient ? first[1] - start : laneBytes;
    if (start > 0xffffffc0)
        return;
    if (gradient && (tapStride <= 0 || tapStride % laneBytes || (taps - 1) * tapStride > 16))
        return;
    for (const offsets of groups.values()) {
        offsets.sort((a, b) => a - b);
        if (offsets.length !== taps || offsets.some((offset, i) => offset !== start + i * tapStride))
            return;
    }
    return { source: rows[0], rows, lane, laneBytes, tapStride, max, start, taps };
}
function rowWordWindow(expr, injected, aliases) {
    const visited = new Set();
    const extrema = windowExtrema(expr, injected, 45, 44, value => {
        if (!(value instanceof IdentifierExpression))
            return value;
        const alias = aliases.get(value.text);
        if (!alias)
            return value;
        visited.add(value.text);
        return alias;
    });
    if (extrema && visited.size === aliases.size)
        return rectangularWordWindow(extrema);
    return undefined;
}
function wordGradient(expr, injected, aliases) {
    const resolve = resolveWordLocals(expr, aliases, true);
    if (!resolve)
        return;
    const result = resolve(expr);
    if (!(result instanceof CallExpression) || result.args.length !== 2)
        return;
    const diff = /^sub<[iu](8|16|32)>$/.exec(laneOperation(result, injected)?.[0] ?? "");
    if (!diff)
        return;
    const upper = windowExtrema(result.args[0], injected, 45, 44, resolve);
    const lower = windowExtrema(result.args[1], injected, 45, 44, resolve);
    if (!upper || !lower || !upper.max || lower.max || upper.lane !== lower.lane ||
        upper.laneBytes * 8 !== Number(diff[1]))
        return;
    const high = rectangularWordWindow(upper, true), low = rectangularWordWindow(lower, true);
    if (!high || !low || high.start !== low.start || high.taps !== low.taps ||
        high.tapStride !== low.tapStride || high.rows.length !== low.rows.length ||
        !high.rows.every(row => low.rows.includes(row)))
        return;
    return high;
}
function selectedStreamWindow(window, engine) {
    const { lane, taps, max } = window;
    if (taps === 3)
        return lane === "u8" && engine !== "jsc";
    if (taps === 5)
        return lane === "u8" && !max;
    return taps === 7 && max && (lane === "u8" || lane === "i16");
}
function widerWindowStore(window, prefix, result, store, seeded, borrow) {
    const { lane, tapStride, max, start, taps } = window;
    const output = max ? "bool" : "i32";
    const method = borrow ? `borrowExtremum<${lane}, ${output}, ${borrow}>` :
        lane === "u8" ? `byteExtremum<${output}>` : `laneExtremum<${lane}, ${output}>`;
    const combine = (a, b) => `${prefix}.${method}(${a}, ${b})`;
    const end = 16 + (taps - 1) * tapStride;
    const sizes = [taps];
    while (sizes[0] > (seeded ? 2 : 1))
        sizes.unshift(Math.ceil(sizes[0] / 2));
    const names = sizes.map((size, level) => Array.from({ length: 2 + Math.ceil((taps - size) * tapStride / 8) }, (_, i) => `part${level}_${i}`));
    const load = (at) => {
        const offset = Math.min(at, end - 8);
        const value = `load<u64>(p1, ${start + offset})`;
        return at === offset ? value : `${value} >> ${(at - offset) * 8}`;
    };
    const body = names[0].map((name, i) => {
        const at = 8 * i;
        const value = seeded ? combine(load(at), load(at + tapStride)) : load(at);
        return `const ${name} = ${value};`;
    });
    for (let level = 1; level < sizes.length; level++) {
        const previous = names[level - 1];
        const shift = (sizes[level] - sizes[level - 1]) * tapStride;
        const offset = Math.floor(shift / 8);
        const bits = shift % 8 * 8;
        for (const [i, name] of names[level].entries()) {
            const high = previous[i + offset];
            const next = previous[i + offset + 1];
            let shifted = high;
            if (bits)
                shifted = next ? `(${high} >> ${bits}) | (${next} << ${64 - bits})` : `${high} >> ${bits}`;
            body.push(`const ${name} = ${combine(previous[i], shifted)};`);
        }
    }
    const [lo, hi] = names[names.length - 1];
    return `
    if (!ASC_FEATURE_THREADS) {
      const limit = u64(memory.size()) << 16;
      if (u64(p1) + ${start + end} <= limit) {
        ${body.join("\n")}
        const ${result}lo = ${lo};
        const ${result}hi = ${hi};
        ${prefix}.publishLanePair<${lane}>(${lo}, ${hi});
        ${store}
        return;
      }
    }
  `;
}
function windowStore(window, prefix, result, store, reuseLoads, borrow) {
    const { method, start, middle, end } = window;
    const combineWords = (a, b) => method === "max<u8>" || method === "min<u8>"
        ? borrow
            ? `${prefix}.borrowExtremum<u8, ${method.startsWith("max") ? "bool" : "i32"}, ${borrow}>(${a}, ${b})`
            : `${prefix}.byteExtremum<${method.startsWith("max") ? "bool" : "i32"}>(${a}, ${b})`
        : combine(method, [a, b]);
    const offset = (middle - start) * 8;
    const shift = (end - start) * 8;
    const advanced = (lo, hi, bits) => `(${lo} >> ${bits}) | (${hi} << ${64 - bits})`;
    const rememberByte = method.endsWith("<u8>")
        ? `${prefix}.remember_i8x16_high(${result}hi);`
        : "";
    const tailLoads = reuseLoads
        ? `const endHi = load<u64>(p1, ${end + 8});
        const tail = endHi >> ${64 - shift};
        const midLo = ${advanced("lo", "hi", offset)};
        const midHi = ${advanced("hi", "tail", offset)};
        const endLo = ${advanced("lo", "hi", shift)};`
        : `const midLo = load<u64>(p1, ${middle});
        const midHi = load<u64>(p1, ${middle + 8});
        const endLo = load<u64>(p1, ${end});
        const endHi = load<u64>(p1, ${end + 8});`;
    return `
    if (!ASC_FEATURE_THREADS) {
      const limit = u64(memory.size()) << 16;
      if (limit >= ${end + 16} && u64(p1) <= limit - ${end + 16}) {
        const lo = load<u64>(p1, ${start});
        const hi = load<u64>(p1, ${start + 8});
        ${tailLoads}
        const ${result}lo = ${combineWords(combineWords("lo", "midLo"), "endLo")};
        const ${result}hi = ${combineWords(combineWords("hi", "midHi"), "endHi")};
        ${rememberByte}
        ${prefix}.remember(${result}hi);
        ${store}
        return;
      }
    }
  `;
}
export function lowerWordExpressions(source, prefix, injected, inlineHelpers, byteCounts, speedBuild, statement, fuseStores = false, tuneByteDotScratch = false, countWordMaps = false, defaultPairwisePopcount = false, stereoWordStores = false, observableScratch = false, floatMemory, globalAliases, equalWordInputs = false, scalarMemory = false) {
    const reserved = new Set([
        ...injected,
        "usize",
        "void",
        "i8",
        "u8",
        "i16",
        "u16",
        "i32",
        "u32",
        "i64",
        "u64",
        "f32",
        "f64",
    ]);
    const functions = [];
    let shadowed = false;
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    const defaultScratch = wordScratchMode(speedBuild) === undefined;
    const fullMaskMode = process.env["AS_SIMD_FULL_MASKS"];
    const fullMasks = !observableScratch && fullMaskMode === "1";
    const selectedMaskMode = process.env["AS_SIMD_WORD_SELECTED_MASK_TESTS"];
    const selectedMasks = speedBuild && !observableScratch && selectedMaskMode !== "0";
    const selectedPredicates = selectedMasks && process.env["AS_SIMD_WORD_MASK_PREDICATES"] !== "0";
    const avoidBoxedMaskPatterns = selectedMaskMode === undefined && target === "x64" &&
        (engine === "jsc" || engine === "wago");
    const sampledMasks = !observableScratch && fullMaskMode !== "0" && sampledEqualityEnabled(speedBuild);
    const helperEqualityMode = process.env["AS_SIMD_WORD_EQUALITY_HELPERS"];
    const tuneEqualityHelpers = speedBuild && target === "arm64" &&
        (engine === "v8" || engine === "jsc" || engine === "wago");
    const lowerEqualityHelpers = !observableScratch && fullMaskMode !== "0" &&
        (helperEqualityMode === "1" || helperEqualityMode === undefined && tuneEqualityHelpers);
    const privateRecordScratch = !observableScratch && defaultScratch &&
        maskedRecordSchedule(speedBuild) !== undefined;
    const tunedWords = speedBuild && (target === "arm64" || target === "x64");
    const packedStateDefaults = speedBuild && (tunedWords || target === undefined) &&
        process.env["AS_SIMD_WORD_ARITHMETIC"] === undefined &&
        /\b(?:i64x2\.mul\s*\(|v128\.mul\s*<\s*[iu]64\s*>)/.test(source.text) &&
        /\b(?:i64x2\.replace_lane\s*\(|v128\.replace_lane\s*<\s*[iu]64\s*>)/.test(source.text);
    const unsignedLocals = speedBuild && !observableScratch &&
        process.env["AS_SIMD_WORD_ARITHMETIC"] === undefined && process.env["AS_SIMD_WORD_UNSIGNED_GENERICS"] !== "0" &&
        (/\bv128\.(?:abs|add|sub|mul|neg|eq|ne|popcnt)\s*<\s*u(?:8|16|32|64)\s*>/.test(source.text) ||
            (process.env["AS_SIMD_WORD_ORDERED_GENERICS"] !== "0" &&
                /\bv128\.(?:min|max|lt|le|gt|ge)\s*<\s*u(?:8|16|32)\s*>/.test(source.text)));
    const wordStateProfile = (setting) => wordProfileEnabled(setting) ||
        (packedStateDefaults && process.env[setting] === undefined);
    const generalRangeOption = process.env["AS_SIMD_GENERAL_WORD_RANGES"];
    const generalWordRanges = generalRangeOption === undefined ? tunedWords : generalRangeOption === "1";
    const countOption = process.env["AS_SIMD_RANGE_POPCOUNT"];
    let rangePopcount = countOption === "1" || (countOption === undefined &&
        tunedWords && generalRangeOption !== "0");
    const offsetSetting = process.env["AS_SIMD_WORD_IMMEDIATE_OFFSETS"];
    let immediateOffsets = offsetSetting === undefined
        ? packedStateDefaults || (target === "x64" && process.env["AS_SIMD_ENGINE"] === "jsc" &&
            wordProfileEnabled("AS_SIMD_WORD_IMMEDIATE_OFFSETS"))
        : offsetSetting === "1";
    let directFloatMemory = floatMemory;
    let laneMemory = speedBuild && !observableScratch && process.env["AS_SIMD_WORD_LANE_MEMORY"] !== "0" &&
        /\b(?:load|store)(?:8|16|32|64)?_lane\b/.test(source.text);
    const windowMode = process.env["AS_SIMD_WORD_WINDOWS"];
    const streamEngine = engine === "v8" || engine === "jsc" || engine === "wago" ? engine : undefined;
    const streamArm = process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0" && target === "arm64" && streamEngine !== undefined;
    const largePairs = (windowMode === undefined || windowMode === "large-pairs") && streamArm &&
        (engine === "v8" || engine === "jsc") ? engine : undefined;
    const streamDefault = (windowMode === undefined || windowMode === "large-pairs" || windowMode === "previous") && streamArm;
    const portableWordStreams = engine === undefined && scalarMemory &&
        (target === undefined || target === "portable" || target === "arm64" || target === "x64") &&
        process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0";
    const portablePairs = windowMode === undefined && portableWordStreams;
    const orderedPairs = portablePairs || windowMode === "ordered-pairs" ||
        windowMode === undefined && target === "x64" && (engine === "v8" || engine === "jsc") &&
            process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0";
    const pairedWindows = portablePairs ? "loads" : windowMode === "pairs" || orderedPairs ? "all" : largePairs;
    const saturationMode = process.env["AS_SIMD_WORD_SAT_STREAM"] ??
        (speedBuild && target === "x64" && engine === undefined &&
            process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0" ? "multiply-mask-word" : undefined);
    const saturationSchedule = saturationSchedules.find(mode => mode === saturationMode);
    const x64Saturation = target === "x64" && streamEngine !== undefined && process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0";
    const unsignedSaturation = process.env["AS_SIMD_WORD_UNSIGNED_SAT_STREAM"] ?? (x64Saturation ? "word" : undefined);
    const unsignedSchedule = unsignedSaturation === "word" ? "unsigned-word" :
        unsignedSaturation === "pair" ? "unsigned-pair" : undefined;
    const saturationDefault = saturationMode === undefined && (streamArm || x64Saturation) &&
        process.env["AS_SIMD_WORD_SIGNED_SATURATION"] === undefined;
    const indexedSaturation = process.env["AS_SIMD_WORD_INDEXED_SATURATION"];
    const allowStream = speedBuild && !observableScratch && injected.includes("v128");
    const boxWidths = process.env["AS_SIMD_WORD_BOX_SUM"] ??
        (target === undefined || target === "portable" || target === "x64" || target === "arm64" ? "2" : "0");
    let streamBoxes = allowStream && scalarMemory && /^[124]$/.test(boxWidths) &&
        ![...streamLaneNames, ...injected].some(name => globalAliases?.has(name));
    const foldChannelLabels = speedBuild && !observableScratch && process.env["AS_SIMD_CHANNEL_THRESHOLDS"] === "1";
    let packedLabelStreams = allowStream && foldChannelLabels &&
        ![...streamLaneNames, ...injected].some(name => globalAliases?.has(name));
    const gradientWords = Number(process.env["AS_SIMD_WORD_GRADIENT"] ?? (streamArm ? "4" : "0"));
    let streamGradient = allowStream && [2, 4].includes(gradientWords) &&
        ![...streamLaneNames, ...injected].some(name => globalAliases?.has(name));
    const channelEngine = engine === "v8" || engine === "jsc" || engine === "wago";
    const packedChannelDefault = target === undefined && engine === undefined ||
        (target === "arm64" || target === "x64") && channelEngine;
    const byteMapWidth = Number(process.env["AS_SIMD_WORD_BYTE_MAP_CHAIN"] ?? (packedChannelDefault ? "4" : "0"));
    const foldByteReplication = (process.env["AS_SIMD_WORD_REPLICATE_MASK"] ?? (packedChannelDefault ? "1" : "0")) === "1";
    let streamByteMap = allowStream && [2, 4, 8].includes(byteMapWidth) &&
        (source.text.includes("swizzle") || source.text.includes("shuffle")) &&
        ![...streamMemoryNames, ...injected].some(name => globalAliases?.has(name));
    const biasMapWidth = Number(process.env["AS_SIMD_WORD_BIAS_MAP"] ?? "4");
    let streamBias = allowStream && fuseStores && [1, 4].includes(biasMapWidth) &&
        process.env["AS_SIMD_SATURATED_BIAS"] !== "0" && source.text.includes("_sat");
    let biasMeterAllowed = streamBias && !globalAliases?.has("popcnt");
    const floatNarrow = allowStream && (process.env["AS_SIMD_WORD_FLOAT_NARROW"] ??
        (streamArm ? "1" : "0")) === "1";
    const packedMeter = floatNarrow && countWordMaps === "private" && process.env["AS_SIMD_WORD_PACKED_METER"] !== "0";
    const extremaMode = process.env["AS_SIMD_WORD_HORIZONTAL_EXTREMA"] ?? (streamArm ? "direct32" : undefined);
    const floatDotOption = process.env["AS_SIMD_WORD_FLOAT_DOT"];
    const floatDotWidth = Number(floatDotOption);
    const floatDotWidths = floatDotOption !== undefined ? [floatDotWidth, floatDotWidth] :
        engine === "wago" ? [4, 2] : [1, 4];
    let floatDot = allowStream && (floatDotOption === undefined ? streamArm : [1, 2, 4].includes(floatDotWidth));
    const binaryWindowSetting = process.env["AS_SIMD_WORD_BINARY_MORPHOLOGY"];
    const x64ThresholdWindows = binaryWindowSetting === undefined && target === "x64" &&
        process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0" && (engine === "v8" || engine === "jsc");
    const binaryWindow = Number(binaryWindowSetting ??
        (streamArm ? engine === "wago" ? "2" : "4" : x64ThresholdWindows ? "4" : "0"));
    let binaryMorphology = allowStream && injected.includes("i8x16") && [1, 2, 4].includes(binaryWindow);
    const tunedRuntimeWord = x64Saturation && binaryWindowSetting !== "0"
        ? engine === "wago" ? "packed" : "pairs" : undefined;
    const runtimeWordLayout = process.env["AS_SIMD_WORD_RUNTIME_MORPHOLOGY"] ?? tunedRuntimeWord;
    const runtimeWordMorphology = allowStream && process.env["AS_SIMD_BULK_MEMORY"] !== "0" &&
        (runtimeWordLayout === "packed" || runtimeWordLayout === "pairs") ? runtimeWordLayout : undefined;
    const roundedMaskSetting = process.env["AS_SIMD_WORD_ROUNDED_MASKS"];
    let streamRoundedMasks = scalarMemory && allowStream && (roundedMaskSetting === "1" ||
        roundedMaskSetting === undefined && process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0" &&
            (target === "x64" || target === "arm64") && streamEngine !== undefined) &&
        !Array.from(roundedMaskNames).some(name => globalAliases?.has(name));
    const tunedMorphology = process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0" &&
        (target === "arm64" || target === "x64") && streamEngine !== undefined;
    const morphologySchedule = process.env["AS_SIMD_WORD_MORPHOLOGY_STAGES"] ??
        (tunedMorphology ? target === "x64" && engine === "wago" ? "wide" : "direct" : "");
    let streamMorphology = allowStream &&
        (morphologySchedule === "rolling" || morphologySchedule === "direct" || morphologySchedule === "wide") &&
        ![...streamLaneNames, ...injected].some(name => globalAliases?.has(name));
    let streamExtrema = allowStream && ["packed", "banks", "scalar32", "direct", "direct32"].includes(extremaMode ?? "");
    let streamSaturation = (saturationSchedule !== undefined || saturationDefault) && allowStream;
    let streamUnsignedSaturation = allowStream && unsignedSchedule !== undefined &&
        !Array.from(streamLaneNames).some(name => globalAliases?.has(name));
    const predicateOption = process.env["AS_SIMD_WORD_PREDICATE_STREAM"];
    const unaryOption = process.env["AS_SIMD_WORD_UNARY_STREAM"];
    const portableUnary = portableWordStreams && unaryOption === undefined && predicateOption === undefined;
    const unaryWidth = Number(unaryOption ?? (portableUnary ? "8" : streamArm || predicateOption === "1" ? "4" : "0"));
    const unarySchedule = process.env["AS_SIMD_WORD_UNARY_SCHEDULE"] ?? (portableUnary ? "serial" : undefined);
    let streamUnary = allowStream && [2, 4, 8].includes(unaryWidth);
    const predicateDefault = (streamArm || x64Saturation) && {
        signedExtremaOnly: x64Saturation && engine === "jsc",
        delta32: !x64Saturation || engine !== "jsc",
        byteBlend: x64Saturation && engine === "v8",
    };
    let streamPredicates = allowStream && (streamUnary || unaryOption === undefined) && (predicateOption === "1" ? "all" : predicateOption === undefined && predicateDefault);
    const clampOption = process.env["AS_SIMD_WORD_CLAMP_STREAM"];
    const clampWidth = Number(clampOption ?? (process.env["AS_SIMD_WORD_ARITHMETIC"] === "0" ? "0" : "4"));
    let streamClamp = allowStream && [1, 2, 4, 8].includes(clampWidth) &&
        ![...streamLaneNames, ...injected].some(name => globalAliases?.has(name));
    const selectedCursorProfile = target === "x64" && !!streamEngine ||
        target === "arm64" && (streamEngine === "v8" || streamEngine === "jsc");
    const logicThreeProfile = speedBuild && target === "arm64" && streamEngine === "wago";
    const cursorMapMode = process.env["AS_SIMD_WORD_CURSOR_MAPS"] ??
        (selectedCursorProfile && process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0" ? "selected" :
            logicThreeProfile && process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0" ? "logic-three" :
                portableWordStreams ? "portable" : undefined);
    let cursorMaps = allowStream &&
        (cursorMapMode === "selected" || cursorMapMode === "portable" || cursorMapMode === "logic-three" ||
            cursorMapMode === "word" || cursorMapMode === "tile") &&
        ![...streamLaneNames].some(name => globalAliases?.has(name)) ? cursorMapMode : undefined;
    const reverseStreamOption = process.env["AS_SIMD_WORD_REVERSE_STREAM"];
    let reverseStream = !allowStream ? undefined :
        reverseStreamOption === undefined && streamArm && (engine === "v8" || engine === "jsc") ? "8-32" :
            /^(2|4|8)(-serial)?$/.test(reverseStreamOption ?? "") ? reverseStreamOption : undefined;
    const permutationOption = process.env["AS_SIMD_WORD_PERMUTE_STREAM"];
    const permutationDefault = streamArm ? "arm64" :
        target === "x64" && streamEngine && process.env["AS_SIMD_WORD_ARITHMETIC"] !== "0" ? `x64-${streamEngine}` : undefined;
    let permutationStream = !allowStream ? undefined :
        permutationOption === undefined ? permutationDefault :
            /^(4|8)(-shifts|-serial)?$/.test(permutationOption ?? "") ? permutationOption : undefined;
    const indexedOption = process.env["AS_SIMD_WORD_INDEXED_STREAMS"];
    const x64IndexedSaturation = !x64Saturation || indexedOption === "0" ? undefined
        : indexedSaturation === "bound" || indexedSaturation === "staged" || indexedSaturation === "ordered" ? indexedSaturation
            : indexedSaturation === undefined && indexedOption === undefined && saturationDefault ? "staged" : undefined;
    const indexedStreams = indexedOption === "1" ? "all" : indexedOption !== undefined ? false :
        streamArm ? streamEngine : streamPredicates ? "predicate" : false;
    const indexedWindowOption = process.env["AS_SIMD_WORD_INDEXED_WINDOWS"];
    const indexedWindows = indexedOption !== "0" && !globalAliases?.has("usize") &&
        (indexedWindowOption === "1" || indexedWindowOption === undefined && windowMode === undefined && (streamArm || portablePairs));
    const indexedWindowTail = process.env["AS_SIMD_WORD_INDEXED_WINDOW_TAIL"];
    const orderedIndexedWindows = indexedWindowTail === "1" ||
        indexedWindowTail === undefined && indexedWindowOption === undefined && windowMode === undefined && (streamArm || portablePairs);
    const indexedPairs = orderedIndexedWindows && (portablePairs ||
        windowMode === "ordered-pairs" && indexedWindowOption === "1");
    const stagedFpStreams = x64Saturation || portableWordStreams;
    const floatUnaryWidth = Number(process.env["AS_SIMD_WORD_FLOAT_STREAM"] ?? (streamArm || stagedFpStreams ? "4" : "0"));
    const floatScale = process.env["AS_SIMD_WORD_FLOAT_SCALE"] ?? (streamArm ? "sample" : undefined);
    const scaleSchedule = floatScale === "bucket" || floatScale === "probe" || floatScale === "sample" ? floatScale : undefined;
    let streamFloatUnary = allowStream && [2, 4, 8].includes(floatUnaryWidth);
    const floatBinaryOption = process.env["AS_SIMD_WORD_FLOAT_BINARY_STREAM"];
    const floatBinaryPreset = floatBinaryOption === undefined
        ? stagedFpStreams ? "arithmetic" : streamArm && (engine === "v8" || engine === "wago") ? engine : undefined
        : undefined;
    const floatBinaryWidth = Number(floatBinaryOption ?? (floatBinaryPreset === "arithmetic" ? "4" : floatBinaryPreset ? "2" : "0"));
    let streamFloatBinary = allowStream && [2, 4, 8].includes(floatBinaryWidth);
    const floatMemoryPreset = stagedFpStreams ? "staged" : streamArm && engine === "wago" ? "words" : "direct";
    const floatUnaryMemory = process.env["AS_SIMD_WORD_FLOAT_STREAM_MEMORY"] ?? floatMemoryPreset;
    const floatBinaryMemory = process.env["AS_SIMD_WORD_FLOAT_BINARY_MEMORY"] ?? floatMemoryPreset;
    const ordinaryWindows = windowMode === "stream" || pairedWindows || streamDefault;
    const stridedWindowSetting = process.env["AS_SIMD_WORD_STRIDED_WINDOWS"];
    const defaultStridedWindows = stridedWindowSetting === undefined && windowMode === undefined &&
        target === "x64" && !!streamEngine;
    let streamWindows = (ordinaryWindows || defaultStridedWindows) && allowStream;
    const rowWindow = process.env["AS_SIMD_WORD_ROW_WINDOWS"];
    const defaultRows = rowWindow === undefined && streamArm;
    const balancedRows = rowWindow === "balanced" || (defaultRows && engine !== "wago");
    let streamRows = allowStream && (defaultRows || rowWindow === "chain" || rowWindow === "balanced");
    let windows = windowMode === "1" || windowMode === "direct" ||
        windowMode === "wide-tree" || windowMode === "wide-load";
    const counterSetting = process.env["AS_SIMD_WORD_PREDICATE_COUNTERS"];
    const counterDefault = counterSetting === undefined && streamArm;
    const counterAllowed = speedBuild && !observableScratch && (counterSetting === "1" || counterDefault);
    let counterMin = counterAllowed;
    let hasCounter = counterSetting === "1";
    const scalarDefault = packedStateDefaults ? "1" :
        speedBuild && target === "arm64" ? process.env["AS_SIMD_WORD_ARITHMETIC"] : undefined;
    const scalarSetting = process.env["AS_SIMD_WORD_SCALAR_READS"];
    const widenedSums = speedBuild && !observableScratch && scalarSetting !== "0" &&
        process.env["AS_SIMD_WORD_REDUCTIONS"] !== "0" && source.text.includes("extadd_pairwise");
    let scalarReadNames = widenedSums || (scalarSetting ?? (counterAllowed ? "1" : scalarDefault)) === "1";
    const counterLane = (call) => laneOperation(call, injected);
    for (const statement of source.statements)
        walk(statement, (node) => {
            if (node instanceof FunctionDeclaration && node.body)
                functions.push(node);
            if (counterAllowed && !hasCounter && node instanceof CallExpression && counterUpdate(node, counterLane))
                hasCounter = true;
            if ((rangePopcount || countWordMaps || biasMeterAllowed) && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && node.name.text === "popcnt") ||
                (node instanceof ImportStatement && (node.namespaceName?.text === "popcnt" ||
                    node.declarations?.some(decl => decl.name.text === "popcnt"))))) {
                rangePopcount = false;
                countWordMaps = false;
                biasMeterAllowed = false;
            }
            if (scalarReadNames && (((node instanceof DeclarationStatement || node instanceof ParameterNode) &&
                scalarReadBuiltins.has(node.name.text)) ||
                (node instanceof ImportStatement && (scalarReadBuiltins.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => scalarReadBuiltins.has(decl.name.text))))))
                scalarReadNames = false;
            if (counterMin && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && node.name.text === "min") ||
                (node instanceof ImportStatement && (node.namespaceName?.text === "min" ||
                    node.declarations?.some(decl => decl.name.text === "min")))))
                counterMin = false;
            if ((node instanceof DeclarationStatement ||
                node instanceof ParameterNode) &&
                reserved.has(node.name.text))
                shadowed = true;
            if (node instanceof ImportStatement && (node.namespaceName?.text === "usize" ||
                node.declarations?.some(decl => decl.name.text === "usize")))
                shadowed = true;
            if ((node instanceof DeclarationStatement || node instanceof ParameterNode) && node.name.text === "memory" ||
                (node instanceof ImportStatement && (node.namespaceName?.text === "memory" ||
                    node.declarations?.some(decl => decl.name.text === "memory")))) {
                fuseStores = false;
                countWordMaps = false;
            }
            if ((streamWindows || streamRows || streamSaturation || streamBias || streamUnary || reverseStream || permutationStream ||
                streamFloatUnary || streamFloatBinary ||
                streamExtrema || floatDot || binaryMorphology || streamByteMap) && (((node instanceof DeclarationStatement || node instanceof ParameterNode) &&
                streamMemoryNames.has(node.name.text)) ||
                (node instanceof ImportStatement && (streamMemoryNames.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => streamMemoryNames.has(decl.name.text)))))) {
                streamWindows = false;
                streamRows = false;
                streamSaturation = false;
                streamBias = false;
                streamUnary = false;
                streamPredicates = false;
                reverseStream = undefined;
                permutationStream = undefined;
                streamFloatUnary = false;
                streamFloatBinary = false;
                streamExtrema = false;
                floatDot = false;
                binaryMorphology = false;
                streamByteMap = false;
            }
            if ((streamMorphology || streamUnsignedSaturation || streamClamp || streamGradient || streamBoxes || cursorMaps || packedLabelStreams) && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && streamLaneNames.has(node.name.text)) ||
                (node instanceof ImportStatement && (streamLaneNames.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => streamLaneNames.has(decl.name.text)))))) {
                streamMorphology = false;
                streamUnsignedSaturation = false;
                streamClamp = false;
                packedLabelStreams = false;
                streamGradient = false;
                streamBoxes = false;
                cursorMaps = undefined;
            }
            if (streamRoundedMasks && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && roundedMaskNames.has(node.name.text)) ||
                (node instanceof ImportStatement && (roundedMaskNames.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => roundedMaskNames.has(decl.name.text))))))
                streamRoundedMasks = false;
            if ((streamFloatUnary || streamFloatBinary) && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && floatDotNames.has(node.name.text)) ||
                (node instanceof ImportStatement && (floatDotNames.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => floatDotNames.has(decl.name.text)))))) {
                streamFloatUnary = false;
                streamFloatBinary = false;
            }
            if (streamExtrema && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && ["min", "max"].includes(node.name.text)) ||
                (node instanceof ImportStatement && (["min", "max"].includes(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => ["min", "max"].includes(decl.name.text))))))
                streamExtrema = false;
            if (floatDot && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && floatDotNames.has(node.name.text)) ||
                (node instanceof ImportStatement && (floatDotNames.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => floatDotNames.has(decl.name.text))))))
                floatDot = false;
            if ((windows || immediateOffsets) && (((node instanceof DeclarationStatement || node instanceof ParameterNode) &&
                memoryNames.has(node.name.text)) ||
                (node instanceof ImportStatement && (memoryNames.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => memoryNames.has(decl.name.text)))))) {
                immediateOffsets = false;
                windows = false;
            }
            if (laneMemory && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && memoryNames.has(node.name.text)) ||
                (node instanceof ImportStatement && (memoryNames.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => memoryNames.has(decl.name.text))))))
                laneMemory = false;
            if (directFloatMemory && (((node instanceof DeclarationStatement || node instanceof ParameterNode) && memoryNames.has(node.name.text)) ||
                (node instanceof ImportStatement && (memoryNames.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => memoryNames.has(decl.name.text))))))
                directFloatMemory = undefined;
            if (node.typeParameters?.some((p) => reserved.has(p.name.text)))
                shadowed = true;
        });
    if (shadowed)
        return { helpers: [], automaticWordStores: false, fusedWordMaps: false,
            privateWordScratch: false, packedStoreScratch: false, sampledEquality: false };
    const predicateCounters = counterAllowed && hasCounter;
    const profileScalarReads = scalarReadNames && (scalarSetting ?? (predicateCounters ? "1" : scalarDefault)) === "1";
    const wordOffset = (expr, forFloatMemory = false) => {
        if ((!immediateOffsets && !forFloatMemory) || !(expr instanceof IntegerLiteralExpression))
            return undefined;
        const offset = i64_to_f64(expr.value);
        return offset >= 0 && offset <= 0xfffffff7 ? offset : undefined;
    };
    const floatingArithmetic = hasFloatArithmetic(source.text);
    const mapDefinitions = [];
    if (streamByteMap && statement)
        for (const fn of functions)
            fuseWordByteMaps(fn, prefix, byteMapWidth, foldByteReplication, injected, operation, mapDefinitions, statement);
    if (streamBias && statement) {
        const meterMode = process.env["AS_SIMD_WORD_BIAS_METER"] ??
            (target === "arm64" && engine === "wago" ? "arm64-wago" : "source");
        const meters = biasMeterAllowed && (meterMode === "source" || meterMode === "output" || meterMode === "arm64-wago")
            ? meterMode : undefined;
        const lane = (call) => laneOperation(call, injected, true)?.[0];
        for (const fn of functions)
            fuseWordBiasMaps(fn, prefix, mapDefinitions, statement, lane, biasMapWidth, meters);
    }
    const packedMeters = packedMeter && countWordMaps && floatingArithmetic
        ? new Map(functions.map(fn => [fn, wordMapCounts(fn, injected, new Map(), new Set(), true)])) : undefined;
    const definitions = ["1", "direct", "pack", "factored", "factored-xor", "factored-wrap"].includes(byteCounts)
        ? lowerWordByteCounts(source, prefix, injected, byteCounts, statement, speedBuild)
        : [];
    const extremaHelpers = streamExtrema ? wordExtremaHelpers(source, injected) : undefined;
    const privateScratchHelpers = new Set();
    const helpers = new Map(definitions.map((_, i) => [`byte count ${i}`, prefix + i]));
    const reuseSlots = statement && wordStateProfile("AS_SIMD_WORD_REUSE_RESULTS");
    const byteMapHelpers = !observableScratch && injected.includes("v128") &&
        /\bi64x2\s*\.\s*(?:shl|shr_u)\s*\(/.test(source.text) &&
        /\bi8x16\s*\.\s*splat\s*\(/.test(source.text);
    const byteMapLocals = byteMapHelpers && speedBuild && process.env["AS_SIMD_WORD_BYTE_MAP_LOCALS"] === "1";
    const standaloneValues = wordStateProfile("AS_SIMD_WORD_VALUES") ||
        (unsignedLocals || byteMapLocals) && process.env["AS_SIMD_WORD_VALUES"] === undefined;
    const helperMode = process.env["AS_SIMD_WORD_HELPERS"];
    const floatMode = process.env["AS_SIMD_WORD_FLOAT_LANES"];
    const maxFloatOffset = 0xffffffff - 12;
    fuseStores &&= speedBuild;
    const populationHelpers = countWordMaps && speedBuild ? wordHelpers(source, ["u32"]) : undefined;
    const floatStreamHelpers = streamFloatBinary ? wordHelpers(source, ["v128"]) : undefined;
    const inferMapOffsets = speedBuild && (target === "arm64" || fuseStores || countWordMaps);
    const tuneFloat = floatMode === undefined && speedBuild && floatingArithmetic;
    const automaticHelpers = helperMode === undefined && speedBuild && (floatingArithmetic || byteMapHelpers) &&
        process.env["AS_SIMD_WORD_VALUES"] !== "0";
    const helperAliases = process.env["AS_SIMD_WORD_HELPER_BRANCHES"] === "0" ? undefined : globalAliases;
    let vectorHelpers = (standaloneValues && (helperMode === "1" ||
        (packedStateDefaults && helperMode === undefined))) || automaticHelpers
        ? wordHelpers(source, ["v128"], helperAliases) : undefined;
    let automaticWordStores = false;
    let byteMapWordStores = false;
    let fusedWordMapCount = false;
    const wordConstants = new Map();
    if (vectorHelpers) {
        for (const stmt of source.statements) {
            if (!(stmt instanceof VariableStatement))
                continue;
            for (const decl of stmt.declarations) {
                if (decl.flags & 8 &&
                    (simpleType(decl.type ?? undefined, "i64") || simpleType(decl.type ?? undefined, "u64")) &&
                    decl.initializer instanceof IntegerLiteralExpression) {
                    wordConstants.set(decl.name.text, decl.initializer);
                }
            }
        }
    }
    const maskHelperMode = process.env["AS_SIMD_WORD_MASK_HELPERS"] ?? (speedBuild ? "1" : "0");
    const tunedReductionLoads = target === "arm64" && (engine === "v8" || engine === "jsc" || engine === "wago");
    const reduceLoads = speedBuild && process.env["AS_SIMD_WORD_REDUCTIONS"] !== "0" &&
        (process.env["AS_SIMD_WORD_REDUCTION_LOADS"] ?? (tunedReductionLoads ? "1" : "0")) === "1";
    const scalarHelpers = maskHelperMode === "1" || reduceLoads
        ? wordHelpers(source, ["i32", "u32", "bool"], helperAliases) : undefined;
    const maskHelpers = maskHelperMode === "1" ? scalarHelpers : undefined;
    const wideningHelpers = widenedSums && scalarReadNames && maskHelpers
        ? vectorHelpers ?? wordHelpers(source, ["v128"]) : undefined;
    const wordRanges = (process.env["AS_SIMD_WORD_RANGES"] ?? (speedBuild ? "1" : "0")) === "1";
    const laneSets = laneEqualityMode(speedBuild);
    const localsMode = process.env["AS_SIMD_WORD_LOCALS"];
    const splitLocals = statement && standaloneValues &&
        (wordStateProfile("AS_SIMD_WORD_LOCALS") || (unsignedLocals || byteMapLocals) && localsMode === undefined);
    const insertLanes = splitLocals && profileScalarReads && process.env["AS_SIMD_WORD_LANE_INSERT"] !== "0";
    const laneInsert = (call) => insertLanes ? wordLaneInsert(call, injected) : undefined;
    const splitCaptures = statement && (localsMode === "captures" || (localsMode === undefined && speedBuild));
    const capturedShifts = process.env["AS_SIMD_WORD_CAPTURED_SHIFTS"] !== "0";
    const tunedMixedMasks = target === "x64" && (engine === "v8" || engine === "jsc" || engine === "wago");
    const mixedMaskMode = process.env["AS_SIMD_EXTENDED_NARROW_MASKS"];
    const mixedMasks = mixedMaskMode === undefined && tunedMixedMasks ? "ordered" : mixedMaskMode === "1";
    const packedLimitMode = process.env["AS_SIMD_WORD_PACKED_LIMITS"];
    const packedLimits = packedLimitMode === undefined ? tunedMixedMasks : packedLimitMode === "1";
    const packedFloatLimitMode = process.env["AS_SIMD_WORD_PACKED_FLOAT_LIMITS"];
    const packedFloatLimits = packedFloatLimitMode === undefined ? tunedMixedMasks : packedFloatLimitMode === "1";
    const packedFloatPairMode = process.env["AS_SIMD_WORD_FLOAT_PAIRS"];
    const packedFloatPairs = packedFloatPairMode === undefined ? tunedMixedMasks : packedFloatPairMode === "1";
    const repairedMode = process.env["AS_SIMD_WORD_REPAIRED_COMPARE"];
    const repairedComparisons = speedBuild && !observableScratch && (repairedMode === undefined
        ? tunedMixedMasks
        : repairedMode === "1");
    const unsignedRanges = (process.env["AS_SIMD_UNSIGNED_RANGES"] ??
        (tunedWords ? "1" : "0")) === "1";
    const reverseMode = process.env["AS_SIMD_WORD_REVERSE"] ??
        (target === "x64" && localsMode === undefined && splitCaptures && !splitLocals ? "wide" : undefined);
    const reverse = reverseMode === "wide" || reverseMode === "lanes" || reverseMode === "stages"
        ? { prefix, mode: reverseMode } : undefined;
    const tunedByteRouting = speedBuild && (target === "arm64" || target === "x64") &&
        (engine === "v8" || engine === "jsc" || engine === "wago");
    const tunePackedStores = tunedByteRouting && target === "arm64" &&
        defaultScratch && process.env["AS_SIMD_PACKED_STORE_SCRATCH"] !== "0";
    let packedStoreScratch = false;
    const tunedMultiplyRouting = tunedByteRouting && (engine === "wago" || (target === "arm64" && engine === "jsc"));
    const routingMode = process.env["AS_SIMD_WORD_BYTE_ROUTING"] ??
        (tunedMultiplyRouting ? "mul" : tunedByteRouting ? "1" : "0");
    const byteRouting = speedBuild && (routingMode === "1" || routingMode === "mul")
        ? { prefix, multiply: routingMode === "mul" } : undefined;
    const tuneRoutingScratch = tunedByteRouting && defaultScratch;
    const sharedShuffle = process.env["AS_SIMD_WORD_SHUFFLE_SHARE"];
    const shareLaneStores = sharedShuffle === undefined && speedBuild && target === "arm64" &&
        (engine === "v8" || engine === "jsc");
    const packedShuffle = (expr, vectors, share = false, liveBytes) => shuffleWords(expr, injected, vectors, reverse, byteRouting, share, liveBytes);
    const { add32, rotate32 } = packedArithmeticSchedule();
    const popcountSchedule = process.env["AS_SIMD_WORD_PAIRWISE_POPCOUNT"] ??
        (defaultPairwisePopcount ? "1" : undefined);
    const pairwisePopcount = speedBuild && (popcountSchedule === "1" || popcountSchedule === "32");
    const splitPopcountLocals = speedBuild && (pairwisePopcount || popcountSchedule === "split") &&
        source.text.includes("extadd_pairwise") && source.text.includes("popcnt");
    const laneAlgebra = process.env["AS_SIMD_WORD_LANE_ALGEBRA"] ?? (speedBuild ? "1" : "0");
    const packedCore = laneAlgebra === "1" || laneAlgebra === "core";
    const packedComparisons = laneAlgebra === "1" || laneAlgebra === "compare";
    const packedPairwiseSums = (process.env["AS_SIMD_WORD_PAIRWISE_SUMS"] ??
        (speedBuild && target === "arm64" ? process.env["AS_SIMD_WORD_ARITHMETIC"] : undefined)) === "1";
    const uniformExtrema = process.env["AS_SIMD_WORD_UNIFORM_EXTREMA"] === "1";
    const uniformClamp = (process.env["AS_SIMD_WORD_UNIFORM_CLAMP"] ??
        (speedBuild && target === "arm64" && (engine === "v8" || engine === "jsc") ? "1" : "0")) === "1";
    const uniformSaturationSetting = process.env["AS_SIMD_WORD_UNIFORM_SATURATION"];
    const uniformSaturation = uniformSaturationSetting === "1";
    const armSignedBias = uniformSaturationSetting === undefined && speedBuild && target === "arm64";
    const laneCall = (call) => laneOperation(call, injected, packedComparisons);
    const integerAffine = speedBuild && !observableScratch &&
        targetScheduleEnabled(process.env["AS_SIMD_INTEGER_AFFINE"], true);
    const factorProducts = integerAffine && !!integerProductFactoring(speedBuild);
    const affineLane = (call) => laneCall(call)?.[0];
    const affineShift = (call) => wordShift(call, injected);
    const productConstructor = (call) => {
        if (!(call.expression instanceof IdentifierExpression) || call.typeArguments?.length)
            return;
        const name = call.expression.text;
        if (!injected.includes(name))
            return;
        if (name === "i16x8")
            return 16;
        if (name === "i32x4")
            return 32;
        if (name === "i64x2")
            return 64;
        return undefined;
    };
    const equalityHelpers = lowerEqualityHelpers
        ? wordEqualityHelpers(source, result => {
            if (result instanceof BinaryExpression && result.operator === 76) {
                const comparison = fullIntegerComparison(result, injected, laneCall, sampledMasks);
                if (comparison)
                    return { operands: comparison.operands, bits: comparison.bits };
            }
            if (!(result instanceof UnaryPrefixExpression) || result.operator !== 95 ||
                !(result.operand instanceof CallExpression) || reduction(result.operand, injected) !== "any_true")
                return;
            const xor = result.operand.args[0];
            if (xor instanceof CallExpression && injected.includes("v128") && operation(xor) === "xor" && xor.args.length === 2)
                return { operands: xor.args, bits: -1n };
            return undefined;
        }, globalAliases) : undefined;
    const equalitySelectors = new Map();
    let sampledEquality = false;
    const tunedWordNarrowing = tunedByteRouting && target === "arm64";
    const wordAverages = (process.env["AS_SIMD_WORD_ROUNDED_AVERAGE"] ??
        (tunedWordNarrowing ? "1" : "0")) === "1" && source.text.includes("narrow");
    const wordDifferences = (process.env["AS_SIMD_WORD_ABS_DIFF"] ??
        (tunedByteRouting ? "1" : "0")) === "1";
    const packedByteProducts = speedBuild && !observableScratch && source.text.includes("dot");
    const pairedSquares = packedByteProducts && process.env["AS_SIMD_WORD_BYTE_SQUARES"] !== "0";
    const pairedProducts = packedByteProducts && process.env["AS_SIMD_WORD_BYTE_PRODUCTS"] === "1";
    const inlineByteProducts = process.env["AS_SIMD_WORD_BYTE_PRODUCTS_INLINE"] === "1";
    const quarterOption = process.env["AS_SIMD_WORD_WEIGHTED_AVERAGE"] ??
        (tunedWordNarrowing ? "1" : undefined);
    const wordQuarter = !observableScratch && (quarterOption === "1" || quarterOption === "multiply");
    const saturatingGain = process.env["AS_SIMD_WORD_SATURATING_GAIN"] ??
        (tunedWordNarrowing ? "1" : "0");
    const saturatingAdds = (process.env["AS_SIMD_WORD_SATURATING_ADDS"] ??
        (packedCore ? "1" : "0")) === "1";
    const portableSaturation = speedBuild && !observableScratch && portableSaturationDefaults();
    const signedSaturation = process.env["AS_SIMD_WORD_SIGNED_SATURATION"] ??
        (portableSaturation || (target === "x64" || target === "arm64") &&
            wordProfileEnabled("AS_SIMD_WORD_SIGNED_SATURATION") ? "1" : undefined);
    const tuneSignedSaturation = tunedByteRouting && target === "arm64" &&
        process.env["AS_SIMD_WORD_ARITHMETIC"] === undefined;
    const byteExtremaSetting = process.env["AS_SIMD_WORD_BYTE_EXTREMA"];
    const borrowPreset = speedBuild && target === "arm64"
        ? engine === "jsc" ? "1" : engine === "v8" || engine === "wago" ? "shift" : undefined
        : undefined;
    const borrowMode = process.env["AS_SIMD_WORD_EXTREMA_BORROW"] ?? borrowPreset;
    const borrow = borrowMode === "1" ? "i32" : borrowMode === "shift" ? "bool" : undefined;
    const byteExtrema = (target === "x64" || target === "arm64" || byteExtremaSetting === "1") &&
        wordProfileEnabled("AS_SIMD_WORD_BYTE_EXTREMA");
    const broadcastMode = process.env["AS_SIMD_WORD_BROADCAST_MULTIPLY"] ??
        ((target === "x64" || target === "arm64") && wordProfileEnabled("AS_SIMD_WORD_BROADCAST_MULTIPLY")
            ? "residual" : undefined);
    const residualFusion = broadcastMode === "residual";
    const affineFusion = residualFusion || broadcastMode === "affine";
    const broadcastMultiply = affineFusion || broadcastMode === "1";
    const shiftBroadcast = broadcastMultiply &&
        (process.env["AS_SIMD_WORD_BROADCAST_SHIFT"] ?? (tunedWordNarrowing ? "1" : "0")) === "1";
    const byteDots = wordProfileEnabled("AS_SIMD_WORD_BYTE_DOT");
    const halfwordDotDefault = speedBuild && target === "arm64" ? process.env["AS_SIMD_WORD_ARITHMETIC"] : undefined;
    const halfwordDots = (process.env["AS_SIMD_WORD_HALFWORD_DOT"] ?? halfwordDotDefault) === "1";
    const boundedDots = (process.env["AS_SIMD_WORD_BOUNDED_DOT"] ?? halfwordDotDefault) === "1";
    const halfwordDotBias = halfwordDots &&
        (process.env["AS_SIMD_WORD_HALFWORD_DOT_BIAS"] ?? halfwordDotDefault) === "1";
    const narrow32 = process.env["AS_SIMD_WORD_NARROW32"] ?? (halfwordDotDefault === "1" ? "shifts" : undefined);
    const q15Constant = (process.env["AS_SIMD_WORD_Q15_CONSTANT"] ?? halfwordDotDefault) === "1";
    const gatherShifts = narrow32 === "shifts";
    const shiftedHalfword = (expr) => {
        if (!(expr instanceof CallExpression) || wordShift(expr, injected) !== "shr<i32>")
            return false;
        const amount = expr.args[1];
        return amount instanceof IntegerLiteralExpression && (i64_to_f64(amount.value) & 31) >= 16;
    };
    const halfwordScalars = broadcastMultiply || broadcastMode === "0";
    const consecutive = standaloneValues && wordStateProfile("AS_SIMD_WORD_ASSIGNMENTS");
    const unaryPermutations = new Map();
    if ((consecutive || splitLocals) && process.env["AS_SIMD_WORD_SHUFFLES"] !== "0") {
        for (const fn of source.statements) {
            if (!(fn instanceof FunctionDeclaration) || fn.typeParameters?.length ||
                !(fn.body instanceof BlockStatement) || fn.body.statements.length !== 1 ||
                fn.signature.parameters.length !== 1 || !simpleType(fn.signature.returnType, "v128"))
                continue;
            const [param] = fn.signature.parameters;
            const [ret] = fn.body.statements;
            if (!simpleType(param.type, "v128") || !(ret instanceof ReturnStatement) ||
                !(ret.value instanceof CallExpression))
                continue;
            const permutation = unaryWordPermutation(ret.value, param.name.text, injected, rotate32 === "scalar");
            if (permutation)
                unaryPermutations.set(fn.name.text, permutation);
        }
    }
    const standaloneShuffles = process.env["AS_SIMD_WORD_SHUFFLES"] !== "0" &&
        wordProfileEnabled("AS_SIMD_WORD_SHUFFLE_VALUES");
    const indexed = process.env["AS_SIMD_WORD_ADDRESSES"] !== "0";
    const loadConstructor = (call) => speedBuild && injected.includes("v128") &&
        process.env["AS_SIMD_WORD_LOAD_CONSTRUCTORS"] !== "0" ? wordLoadConstructor(call) : undefined;
    const setting = process.env["AS_SIMD_INTEGER_INDICES"];
    const integerIndices = indexed && targetScheduleEnabled(setting, true);
    const addressType = (type) => simpleType(type, "usize") ||
        (integerIndices && (simpleType(type, "i32") || simpleType(type, "u32")));
    const vectorInitializer = (initializer, equalityInput = false, packedSum = false) => {
        const op = operation(initializer);
        const target = initializer.expression;
        if (equalityInput && op && operations.has(op))
            return true;
        if (reduceLoads && laneCall(initializer)?.[0].startsWith("splat<"))
            return true;
        return op === "load" || loadConstructor(initializer) !== undefined ||
            (laneMemory && wordLaneMemory(initializer)?.store === false) || ((standaloneValues || packedSum) && Boolean(operations.has(op ?? "") || laneCall(initializer) ||
            laneInsert(initializer) ||
            wordShift(initializer, injected) || packedShuffle(initializer) ||
            (splitLocals && target instanceof IdentifierExpression && injected.includes(target.text) &&
                /^i(?:8x16|16x8|32x4|64x2)$/.test(target.text))));
    };
    const vectorDeclaration = ({ type, initializer }, equalityInput = false, packedSum = false) => simpleType(type ?? undefined, "v128") ||
        (!type && initializer instanceof CallExpression && vectorInitializer(initializer, equalityInput, packedSum));
    const unsignedHalfwordBound = (expr) => {
        if (!(expr instanceof CallExpression))
            return;
        const method = laneCall(expr)?.[0];
        if (method === "extend_low<u8>" || method === "extend_high<u8>")
            return 255;
        if (method === "extadd_pairwise<u8>")
            return 510;
        return undefined;
    };
    const laneMethod = (call) => laneCall(call)?.[0];
    const globalSplats = speedBuild && !observableScratch && process.env["AS_SIMD_WORD_GLOBAL_SPLATS"] !== "0"
        ? globalWordSplats(source, laneMethod) : undefined;
    const intervalUnion = speedBuild && !observableScratch && process.env["AS_SIMD_WORD_INTERVAL_UNION"] !== "0" &&
        process.env["AS_SIMD_UNSIGNED_RANGES"] !== "0";
    const sumThresholds = speedBuild && !observableScratch && process.env["AS_SIMD_WORD_SUM_THRESHOLDS"] === "1";
    const intervalLiteral = (expr, width) => {
        const splat = expr instanceof IdentifierExpression ? globalSplats?.get(expr.text) : undefined;
        return splat?.width === width ? splat.value : wordBiasLiteral(expr, width, laneMethod);
    };
    const widenedGain = !observableScratch && (process.env["AS_SIMD_WORD_WIDENED_GAIN"] ??
        (tunedWordNarrowing ? "1" : "0")) === "1" && source.text.includes("narrow");
    const wrappingShift = !observableScratch && (process.env["AS_SIMD_WORD_WRAPPING_SHIFTS"] ??
        (tunedWordNarrowing ? "1" : "0")) === "1" && /\bnarrow/.test(source.text);
    const widenedSaturation = !observableScratch && (process.env["AS_SIMD_WORD_WIDENED_SATURATION"] ??
        (tunedByteRouting || portableSaturation ? "1" : "0")) === "1" && source.text.includes("narrow");
    const crossSignSaturation = widenedSaturation && crossSignSaturationEnabled(false);
    const widenedQuarter = wordQuarter && source.text.includes("narrow");
    const widenedMasks = speedBuild && !observableScratch && process.env["AS_SIMD_NARROW_MASKS"] !== "0" &&
        source.text.includes("narrow") && /\bextend_(?:low|high)/.test(source.text);
    let foldedWrapping = false;
    if (widenedGain || wrappingShift || widenedSaturation || widenedQuarter || widenedMasks) {
        const folded = new Set();
        for (const fn of functions) {
            const shift = (call) => wordShift(call, injected);
            const gain = widenedGain && foldWordNarrowing(fn, injected, operation, laneMethod, shift, { gains: true }).gain;
            const wrapping = wrappingShift && foldWordNarrowing(fn, injected, operation, laneMethod, shift, { wrapping: true }).wrapping;
            const saturation = widenedSaturation &&
                foldWordNarrowing(fn, injected, operation, laneMethod, shift, { saturation: true, crossSignSaturation }).saturation;
            const quarter = widenedQuarter &&
                foldWordNarrowing(fn, injected, operation, laneMethod, shift, { weighted: true }).weighted;
            const masks = widenedMasks && foldWordNarrowing(fn, injected, operation, laneMethod, shift, { masks: true, mixedMasks, packedLimits, packedFloatLimits, packedFloatPairs }).masks;
            foldedWrapping ||= wrapping;
            if ((gain || wrapping || saturation || quarter || masks) && source.statements.includes(fn))
                folded.add(fn.name.text);
        }
        if (folded.size && helperMode !== "0" && process.env["AS_SIMD_WORD_VALUES"] !== "0") {
            vectorHelpers ??= new Map();
            for (const [name, helper] of wordHelpers(source, ["v128"], helperAliases))
                if (folded.has(name))
                    vectorHelpers.set(name, helper);
        }
    }
    const stereoHelper = prefix + "StereoPair";
    const recognizeStereo = stereoWordStores && source.text.includes("shuffle");
    let fusedStereoStores = false;
    let fusedHalfwordStereoStores = false;
    let foldedWordAverages = false;
    const foldNibblePopcount = speedBuild && !observableScratch && injected.includes("i8x16") &&
        source.text.includes("swizzle") && process.env["AS_SIMD_WORD_NIBBLE_POPCOUNT"] !== "0";
    const foldSaturatedThreshold = !observableScratch &&
        (source.text.includes("_sat") ||
            (process.env["AS_SIMD_MAGNITUDE_THRESHOLDS"] !== "0" && source.text.includes("abs"))) &&
        process.env["AS_SIMD_SATURATED_THRESHOLD"] !== "0";
    const foldSaturatedBias = !observableScratch && source.text.includes("_sat") &&
        process.env["AS_SIMD_SATURATED_BIAS"] !== "0";
    const splitConditionalStores = !observableScratch && source.text.includes("?") &&
        process.env["AS_SIMD_WORD_CONDITIONAL_STORES"] !== "0";
    const splitConditionalLocals = !observableScratch && !!statement && speedBuild &&
        source.text.includes("?") && localsMode !== "0" && process.env["AS_SIMD_WORD_CONDITIONAL_LOCALS"] !== "0";
    const foldExtremaThreshold = speedBuild && !observableScratch && process.env["AS_SIMD_EXTREMA_THRESHOLD"] !== "0" &&
        /\b(?:v128|i8x16|i16x8|i32x4)\s*\.\s*(?:min|max)\b|\bi(?:8x16|16x8|32x4)\s*\.\s*(?:min|max)_[su]\b/.test(source.text);
    const foldSelectedLabelThreshold = !observableScratch && injected.includes("v128") &&
        process.env["AS_SIMD_SELECTED_LABEL_THRESHOLD"] !== "0" && source.text.includes("bitselect");
    for (const fn of functions) {
        const selectedTests = selectedMasks ? selectedWordMasks(fn.body, injected) : undefined;
        const selectedMaskLocals = new Set();
        if (statement && localsMode !== "0" && process.env["AS_SIMD_WORD_VALUES"] !== "0") {
            for (const call of selectedTests?.keys() ?? []) {
                const input = call.args[0];
                if (input instanceof IdentifierExpression)
                    selectedMaskLocals.add(input.text);
            }
        }
        let laneLocals = false;
        if (laneMemory && localsMode !== "0")
            walk(fn.body, node => {
                if (node instanceof CallExpression && wordLaneMemory(node))
                    laneLocals = true;
            });
        let packedSumLocals = false;
        if (wideningHelpers && statement && localsMode === undefined && process.env["AS_SIMD_WORD_VALUES"] !== "0") {
            walk(fn.body, node => {
                if (packedSumLocals || !(node instanceof CallExpression) || !(node.expression instanceof IdentifierExpression) ||
                    node.args.length !== 1 || node.typeArguments?.length ||
                    !horizontalWordSum(maskHelpers?.get(node.expression.text), injected))
                    return;
                const [arg] = node.args;
                if (!(arg instanceof CallExpression))
                    return;
                const helper = arg.expression instanceof IdentifierExpression && !arg.typeArguments?.length && arg.args.length === 1
                    ? wideningHelpers.get(arg.expression.text) : undefined;
                packedSumLocals = widenedWordSumInput(arg, laneMethod, helper) !== undefined;
            });
        }
        const scalarReads = profileScalarReads || packedSumLocals || laneLocals;
        if (splitConditionalStores)
            splitConditionalWordStores(fn, prefix, laneCall, vectorHelpers);
        if (foldExtremaThreshold)
            foldWordExtremaThresholds(fn, laneMethod);
        if (foldSaturatedThreshold)
            foldWordSaturatedThresholds(fn, laneMethod);
        if (foldSaturatedBias)
            foldWordSaturatedBiases(fn, laneMethod);
        if (foldNibblePopcount)
            foldWordNibblePopcounts(fn, laneMethod, operation, call => wordShift(call, injected));
        if (floatDot && statement)
            lowerWordFloatDot(fn, prefix, injected, floatDotWidths, statement);
        if ((wordAverages || (wordDifferences && source.text.includes("narrow"))) &&
            foldWordNarrowing(fn, injected, operation, laneMethod, call => wordShift(call, injected), { averages: wordAverages, differences: wordDifferences }).average)
            foldedWordAverages = true;
        if (recognizeStereo && statement) {
            const fused = fuseStereoStores(fn, injected, operation, stereoHelper, statement, stereoWordStores === "halfwords");
            fusedStereoStores ||= fused.bytes;
            fusedHalfwordStereoStores ||= fused.halfwords;
        }
        const widePopcounts = pairwisePopcount && splitPopcountLocals
            ? exposeWordPopcountChains(fn, laneMethod, operation, call => wordShift(call, injected), popcountSchedule === "1")
            : undefined;
        const pointers = new Map(fn.signature.parameters
            .filter((p) => addressType(p.type))
            .map((p) => [p.name.text, [fn.body]]));
        const inferredPointers = new Map();
        const pointerAliases = [];
        const usizeAliases = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "usize")).map(p => p.name.text));
        const otherBindings = new Set(fn.signature.parameters.map(param => param.name.text));
        const vectors = new Set();
        const conditionalLocals = [];
        const scalars = new Map();
        const halfwords = new Map();
        const seen = new Set();
        const ambiguous = new Set();
        const vectorAliases = new Map();
        const vectorScopes = new Map();
        const boundedLocals = new Map();
        const byteDotLocals = new Map();
        const halfwordSplats = new Map();
        const productScales = new Map();
        const popcountLocals = new Set();
        const counterLocals = new Set();
        const constructorLocals = new Set();
        if (predicateCounters && localsMode === undefined && process.env["AS_SIMD_WORD_VALUES"] !== "0")
            walk(fn.body, node => {
                if (!(node instanceof ExpressionStatement) || !(node.expression instanceof BinaryExpression))
                    return;
                const { left, right, operator } = node.expression;
                if (operator !== 101 || !(left instanceof IdentifierExpression) || !(right instanceof CallExpression))
                    return;
                const input = counterUpdate(right, laneCall)?.value;
                if (input instanceof IdentifierExpression && input.text === left.text)
                    counterLocals.add(left.text);
            });
        const boundedCounters = counterLocals.size && fn.body instanceof BlockStatement &&
            process.env["AS_SIMD_WORD_COUNTER_BOUNDS"] !== "0"
            ? boundedPredicateCounters(fn.body, counterMin, (expr, width) => expr instanceof CallExpression &&
                (laneMethod(expr) === `splat<i${width}>` || laneMethod(expr) === `splat<u${width}>`) && expr.args.length === 1 &&
                expr.args[0] instanceof IntegerLiteralExpression && i64_to_f64(expr.args[0].value) === 0, call => counterUpdate(call, laneCall)) : undefined;
        if (splitPopcountLocals && localsMode === undefined)
            walk(fn.body, node => {
                if (!(node instanceof CallExpression))
                    return;
                const input = widePopcounts?.get(node) ?? groupedWordPopcount(node, laneMethod)?.input;
                if (input instanceof IdentifierExpression)
                    popcountLocals.add(input.text);
            });
        const packedProducts = factorProducts && localsMode !== "0" && process.env["AS_SIMD_WORD_VALUES"] !== "0";
        const packedProductConstants = packedProducts && process.env["AS_SIMD_PACKED_PRODUCT_CONSTANTS"] !== "0";
        const declarations = laneLocals || splitLocals || packedSumLocals || splitCaptures || splitConditionalLocals ||
            packedProducts || popcountLocals.size || counterLocals.size || selectedMaskLocals.size
            ? new Map() : undefined;
        const productCaptures = pairedSquares || pairedProducts ? new Map() : undefined;
        const equalityCaptures = new Set();
        if (declarations && equalityHelpers?.size && localsMode !== "0")
            walk(fn.body, node => {
                if (!(node instanceof CallExpression) || !(node.expression instanceof IdentifierExpression) ||
                    equalityHelpers.get(node.expression.text)?.arity !== node.args.length)
                    return;
                for (const input of node.args.slice(0, 2)) {
                    if (input instanceof IdentifierExpression)
                        equalityCaptures.add(input.text);
                }
            });
        for (const p of fn.signature.parameters) {
            seen.add(p.name.text);
            if (simpleType(p.type, "v128")) {
                vectors.add(p.name.text);
                vectorScopes.set(p.name.text, fn.body);
            }
            if (p.type instanceof NamedTypeNode &&
                simpleType(p.type, p.type.name.identifier.text))
                scalars.set(p.name.text, p.type.name.identifier.text);
        }
        if (splitLocals && wordProfileEnabled("AS_SIMD_WORD_LOCAL_SCOPES") && fn.body instanceof BlockStatement)
            separateShadowedVectors(fn.body, seen, prefix, vectorDeclaration, scalarReads);
        let nested = false;
        const scopes = new WeakMap();
        const labelPredicates = foldSelectedLabelThreshold
            ? new Map() : undefined;
        walk(fn.body, (n, parent) => {
            const scope = n instanceof BlockStatement || n instanceof ForStatement
                ? n
                : parent && scopes.get(parent);
            if (scope)
                scopes.set(n, scope);
            if (n instanceof FunctionDeclaration)
                nested = true;
            if (n instanceof VariableDeclaration) {
                const name = n.name.text;
                const init = n.initializer;
                if (labelPredicates && scope instanceof BlockStatement && parent instanceof VariableStatement &&
                    scope.statements.includes(parent) && init && (n.flags & 8) &&
                    (!n.type || simpleType(n.type, "v128")))
                    labelPredicates.set(name, { decl: n, scope });
                if (productCaptures && n.flags & 8 && init)
                    productCaptures.set(name, n);
                const conditional = splitConditionalLocals && init instanceof TernaryExpression;
                if (conditional)
                    conditionalLocals.push(n);
                const constructor = init instanceof CallExpression && loadConstructor(init);
                if (!capturedShifts && constructor)
                    constructorLocals.add(name);
                if (counterLocals.size && init instanceof CallExpression && laneMethod(init)?.startsWith("extadd_pairwise<") &&
                    init.args[0] instanceof IdentifierExpression && counterLocals.has(init.args[0].text))
                    counterLocals.add(name);
                const selectedCapture = selectedMaskLocals.has(name) && (n.flags & 8) !== 0;
                if (laneLocals || splitLocals || packedSumLocals || conditional || selectedCapture ||
                    popcountLocals.has(name) || counterLocals.has(name) ||
                    (n.flags & 8 && equalityCaptures.has(name)) ||
                    (n.flags & 8 && init instanceof CallExpression &&
                        (operation(init) === "load" || constructor)))
                    declarations?.set(name, n);
                if (seen.has(name))
                    ambiguous.add(name);
                seen.add(name);
                if (scope && indexed && addressType(n.type ?? undefined))
                    pointers.set(name, [scope]);
                if (scope && indexed && byteMapHelpers && !globalAliases?.has("usize")) {
                    if (simpleType(n.type ?? undefined, "usize"))
                        usizeAliases.add(name);
                    if (!n.type && n.initializer)
                        pointerAliases.push({ decl: n, scope });
                }
                if (scope && indexed && !n.type && (n.flags & 8) &&
                    ((vectorHelpers && pointerInitializer(n.initializer)) || (inferMapOffsets &&
                        (wordMapOffset(n.initializer) || packedMeter &&
                            (wordMapOffset(n.initializer, undefined, 5) || wordMapOffset(n.initializer, undefined, 6)))))) {
                    const bindings = inferredPointers.get(name);
                    if (bindings)
                        bindings.push(scope);
                    else
                        inferredPointers.set(name, [scope]);
                }
                else
                    otherBindings.add(name);
                if (halfwordScalars && scope && n.type && simpleType(n.type, "i16"))
                    halfwords.set(name, { scope, declared: n });
                if (standaloneValues && !n.type && n.initializer instanceof IdentifierExpression)
                    vectorAliases.set(name, n.initializer);
                if (scope)
                    vectorScopes.set(name, scope);
                if (vectorDeclaration(n, equalityCaptures.has(name), packedSumLocals || laneLocals || selectedCapture) ||
                    (!n.type && counterLocals.has(name) && init instanceof CallExpression && laneMethod(init)))
                    vectors.add(name);
                if (shiftBroadcast && scope && n.flags & 8 && n.initializer instanceof CallExpression &&
                    laneCall(n.initializer)?.[0] === "splat<i16>")
                    halfwordSplats.set(name, { declaration: n, scope });
                if (factorProducts && scope && (n.flags & 8) && init instanceof CallExpression &&
                    (!n.type || simpleType(n.type, "v128")) && wordProductScale(init, affineLane, productConstructor)) {
                    productScales.set(name, { declaration: n, scope, initializer: init });
                }
                if (boundedDots && n.flags & 8) {
                    const bound = unsignedHalfwordBound(n.initializer ?? undefined);
                    if (bound !== undefined)
                        boundedLocals.set(name, { declaration: n, bound });
                }
                if (byteDots && scope && n.flags & 8 && n.initializer instanceof CallExpression &&
                    (!n.type || simpleType(n.type, "v128"))) {
                    const weights = halfwordCoefficients(n.initializer, laneCall(n.initializer)?.[0] === "splat<i16>", injected.includes("i16x8"));
                    if (weights)
                        byteDotLocals.set(name, { declaration: n, scope, weights });
                }
            }
        });
        if (nested)
            continue;
        if (labelPredicates)
            foldWordSelectedLabelThresholds(fn, laneMethod, operation, value => {
                const binding = labelPredicates.get(value.text);
                if (!binding || ambiguous.has(value.text) || value.range.start < binding.decl.range.end ||
                    value.range.end > binding.scope.range.end)
                    return;
                return binding.decl.initializer ?? undefined;
            });
        const unshadowedSimd = !injected.some(name => seen.has(name));
        const affineSafe = integerAffine && unshadowedSimd;
        if (declarations && vectorHelpers) {
            for (const [name, decl] of declarations) {
                const call = decl.initializer;
                if (!decl.type && call instanceof CallExpression && !call.typeArguments?.length &&
                    call.expression instanceof IdentifierExpression && !seen.has(call.expression.text) &&
                    vectorHelpers.get(call.expression.text)?.params.length === call.args.length)
                    vectors.add(name);
            }
        }
        for (const name of ambiguous) {
            pointers.delete(name);
            usizeAliases.delete(name);
            vectors.delete(name);
            scalars.delete(name);
            halfwords.delete(name);
            boundedLocals.delete(name);
            byteDotLocals.delete(name);
            halfwordSplats.delete(name);
            productScales.delete(name);
        }
        const scaledIndices = new Map();
        if (indexed && !globalAliases?.has("usize"))
            walk(fn.body, node => {
                if (!(node instanceof ForStatement))
                    return;
                const form = wordFor(node, true, false, true);
                if (!form || form.type !== (form.byteStride ? "usize" : "u32"))
                    return;
                let shadowed = false;
                walk(node.body, child => {
                    if (child instanceof VariableDeclaration && child.name.text === form.i)
                        shadowed = true;
                });
                if (shadowed)
                    return;
                const scopes = scaledIndices.get(form.i);
                if (scopes)
                    scopes.push({ loop: node, byteStride: form.byteStride });
                else
                    scaledIndices.set(form.i, [{ loop: node, byteStride: form.byteStride }]);
            });
        const predicateCaptures = new Map();
        const predicateReads = new Map();
        if (selectedPredicates && unshadowedSimd && selectedTests?.size && selectedMaskLocals.size) {
            const uses = new Map();
            walk(fn.body, node => {
                if (node instanceof IdentifierExpression && selectedMaskLocals.has(node.text))
                    uses.set(node.text, (uses.get(node.text) ?? 0) + 1);
            });
            for (const [gather, test] of selectedTests) {
                const read = gather.args[0];
                if (!(read instanceof IdentifierExpression) || uses.get(read.text) !== 2 || ambiguous.has(read.text))
                    continue;
                const declaration = declarations?.get(read.text), scope = vectorScopes.get(read.text);
                if (!declaration?.initializer || !(declaration.flags & 8) || !scope ||
                    read.range.start < declaration.range.end || read.range.end > scope.range.end)
                    continue;
                const predicate = selectedMaskPredicate(test, declaration.initializer, laneMethod);
                if (!predicate)
                    continue;
                predicateCaptures.set(declaration.initializer, predicate);
                predicateReads.set(gather, predicate);
            }
        }
        function isUsize(expr) {
            if (expr instanceof IdentifierExpression)
                return usizeAliases.has(expr.text) && pureAddress(expr, pointers);
            if (expr instanceof AssertionExpression)
                return simpleType(expr.toType ?? undefined, "usize");
            if (!(expr instanceof BinaryExpression) || !isUsize(expr.left))
                return false;
            if (expr.operator === 89)
                return expr.right instanceof IntegerLiteralExpression;
            return (expr.operator === 81 || expr.operator === 82) &&
                (expr.right instanceof IntegerLiteralExpression || isUsize(expr.right));
        }
        for (const { decl, scope } of pointerAliases) {
            if (ambiguous.has(decl.name.text) || !decl.initializer || !isUsize(decl.initializer))
                continue;
            usizeAliases.add(decl.name.text);
            pointers.set(decl.name.text, [scope]);
        }
        const resolveProductScale = (value) => {
            if (!(value instanceof IdentifierExpression))
                return value;
            const binding = productScales.get(value.text);
            return binding && value.range.start >= binding.declaration.range.end && value.range.end <= binding.scope.range.end
                ? binding.initializer : value;
        };
        const findProductSum = (expr) => wordIntegerProductSum(expr, affineLane, productConstructor, resolveProductScale);
        const packedScales = new Set();
        if (affineSafe && packedProducts && declarations)
            walk(fn.body, (node, parent) => {
                if (!(node instanceof CallExpression))
                    return;
                const product = findProductSum(node);
                if (!product)
                    return;
                for (const value of product.coefficients) {
                    if (packedProductConstants && value instanceof IdentifierExpression && resolveProductScale(value) !== value)
                        packedScales.add(value.text);
                }
                if (parent instanceof VariableDeclaration && parent.initializer === node && (parent.flags & 8) &&
                    (!parent.type || simpleType(parent.type, "v128")) && !ambiguous.has(parent.name.text)) {
                    declarations.set(parent.name.text, parent);
                    vectors.add(parent.name.text);
                }
            });
        const productInitializers = new WeakSet();
        for (const name of packedScales) {
            const { declaration, initializer } = productScales.get(name);
            declarations?.set(name, declaration);
            vectors.add(name);
            productInitializers.add(initializer);
        }
        const laneStoreBytes = new Map();
        if (laneLocals && (sharedShuffle === "1" || shareLaneStores) && declarations) {
            const outputs = new Map();
            for (const [name, decl] of declarations) {
                const init = decl.initializer;
                if (vectors.has(name) && (decl.flags & 8) && init instanceof CallExpression &&
                    packedShuffle(init, vectors))
                    outputs.set(name, 0);
            }
            if (outputs.size)
                walk(fn.body, (node, parent) => {
                    if (!(node instanceof IdentifierExpression))
                        return;
                    const mask = outputs.get(node.text);
                    if (mask === undefined || declarations.get(node.text)?.name === node)
                        return;
                    const store = parent instanceof CallExpression ? wordLaneMemory(parent) : undefined;
                    if (!store?.store || store.input !== node) {
                        outputs.delete(node.text);
                        return;
                    }
                    const start = (store.half === "hi" ? 8 : 0) + store.shift / 8;
                    outputs.set(node.text, mask | (((1 << (store.width / 8)) - 1) << start));
                });
            for (const [name, bytes] of outputs) {
                if (bytes)
                    laneStoreBytes.set(declarations.get(name).initializer, bytes);
            }
        }
        if (byteDotLocals.size)
            walk(fn.body, (node, parent) => {
                if (!(node instanceof IdentifierExpression))
                    return;
                const binding = byteDotLocals.get(node.text);
                if (!binding || node === binding.declaration.name ||
                    parent instanceof PropertyAccessExpression && parent.property === node)
                    return;
                if (!(parent instanceof CallExpression && parent.args.includes(node) && laneCall(parent)?.[0] === "dot<i16>") ||
                    node.range.start < binding.declaration.range.end || node.range.start < binding.scope.range.start ||
                    node.range.end > binding.scope.range.end)
                    byteDotLocals.delete(node.text);
            });
        for (const [name, bindings] of inferredPointers) {
            if (!otherBindings.has(name) && bindings.every((binding, i) => bindings.slice(0, i).every(other => binding.range.end <= other.range.start || other.range.end <= binding.range.start))) {
                pointers.set(name, bindings);
            }
        }
        for (const [name, original] of vectorAliases) {
            if (ambiguous.has(name) || !vectors.has(original.text))
                continue;
            const scope = vectorScopes.get(original.text);
            if (scope && original.range.start >= scope.range.start &&
                original.range.end <= scope.range.end)
                vectors.add(name);
        }
        const conditionalVector = (expr, depth = 0) => {
            if (expr instanceof TernaryExpression)
                return depth < 8 && conditionalVector(expr.ifThen, depth + 1) && conditionalVector(expr.ifElse, depth + 1);
            if (expr instanceof CallExpression)
                return vectorInitializer(expr) || !!laneCall(expr) || operations.has(operation(expr) ?? "");
            if (!(expr instanceof IdentifierExpression) || !vectors.has(expr.text))
                return false;
            const scope = vectorScopes.get(expr.text);
            return !!scope && expr.range.start >= scope.range.start && expr.range.end <= scope.range.end;
        };
        for (const declaration of conditionalLocals) {
            if (!declaration.type && !ambiguous.has(declaration.name.text) && conditionalVector(declaration.initializer))
                vectors.add(declaration.name.text);
        }
        const byteProducts = new Map();
        if (productCaptures) {
            const saved = (ref) => {
                const decl = productCaptures.get(ref.text), scope = vectorScopes.get(ref.text);
                return decl && scope && !ambiguous.has(ref.text) &&
                    decl.range.end <= ref.range.start && ref.range.end <= scope.range.end ? decl.initializer ?? undefined : undefined;
            };
            walk(fn.body, node => {
                if (!(node instanceof CallExpression) || laneMethod(node) !== "add<i32>" || node.args.length !== 2)
                    return;
                const inputs = pairedByteDotInputs(node.args, laneMethod, saved);
                if (inputs?.every(input => vectors.has(input.text)) &&
                    (inputs[0].text === inputs[1].text ? pairedSquares : pairedProducts))
                    byteProducts.set(node, inputs);
            });
            if (byteProducts.size && declarations && localsMode === undefined && process.env["AS_SIMD_WORD_VALUES"] !== "0") {
                const inputs = new Set([...byteProducts.values()].flat().map(input => input.text));
                for (const [name, decl] of productCaptures) {
                    const init = decl.initializer;
                    if (!(init instanceof CallExpression) || ambiguous.has(name))
                        continue;
                    const [input] = init.args;
                    const extend = laneMethod(init);
                    if ((extend === "extend_low<u8>" || extend === "extend_high<u8>") &&
                        input instanceof IdentifierExpression && inputs.has(input.text)) {
                        declarations.set(name, decl);
                        vectors.add(name);
                    }
                }
            }
        }
        const unshadowed = (target, bindings) => !(bindings ? bindings.has(target.text) : seen.has(target.text));
        const unaryPermutation = (call, bindings) => call.expression instanceof IdentifierExpression &&
            unshadowed(call.expression, bindings) && !call.typeArguments?.length && call.args.length === 1
            ? unaryPermutations.get(call.expression.text) : undefined;
        const findHelper = (call, entries, bindings) => {
            const target = call.expression;
            if (!entries || !(target instanceof IdentifierExpression) || call.typeArguments?.length ||
                !unshadowed(target, bindings))
                return;
            const helper = entries.get(target.text);
            return helper?.params.length === call.args.length ? helper : undefined;
        };
        const privateValues = new Set(vectors);
        for (const param of fn.signature.parameters)
            privateValues.delete(param.name.text);
        const inLoop = new WeakSet();
        if (reuseSlots && fn.body instanceof BlockStatement)
            walk(fn.body, (node, parent) => {
                if (node instanceof ForStatement || node instanceof WhileStatement || node instanceof DoStatement ||
                    (parent && inLoop.has(parent)))
                    inLoop.add(node);
                if (!(node instanceof IdentifierExpression) || !privateValues.has(node.text))
                    return;
                if (parent instanceof VariableDeclaration && parent.name === node)
                    return;
                if (parent instanceof BinaryExpression && parent.operator === 101 && parent.left === node)
                    return;
                if (parent instanceof CallExpression && parent.args.includes(node)) {
                    const op = operation(parent);
                    if (op === "store" && parent.args[1] === node ||
                        op && operations.has(op) || laneCall(parent) ||
                        wordShift(parent, injected) || unaryPermutation(parent) ||
                        reduction(parent, injected) || packedShuffle(parent, vectors))
                        return;
                }
                privateValues.delete(node.text);
            });
        const slots = new Map();
        const streamLoops = [];
        if (streamMorphology && statement)
            streamLoops.push(...streamWordMorphologyStages(fn, prefix, morphologySchedule, operation, call => laneOperation(call, injected)?.[0], definitions, statement));
        if (streamWindows && statement) {
            const matchWindow = (call, resolve, pointer) => {
                if (operation(call) !== "store" || call.typeArguments?.length || call.args.length !== 2)
                    return;
                const window = widerWordWindow(call.args[1], injected, 3, resolve, pointer, stridedWindowSetting === "1" || defaultStridedWindows);
                if (orderedPairs && window && qualifiedPairedWindow(window))
                    return window;
                if (portablePairs || windowMode === "ordered-pairs")
                    return;
                if (defaultStridedWindows && window && window.tapStride !== window.laneBytes)
                    return (window.taps === 3 || window.taps === 5) && (engine !== "jsc" || window.laneBytes !== 2) ? window : undefined;
                if (!ordinaryWindows)
                    return;
                return window && (!streamDefault || selectedStreamWindow(window, engine) || largePairs && qualifiedPairedWindow(window))
                    ? window : undefined;
            };
            const matchCursorWindow = (call, resolve) => {
                const previous = matchWindow(call, resolve);
                if (previous || !streamArm)
                    return previous;
                if (operation(call) !== "store" || call.typeArguments?.length || call.args.length !== 2)
                    return undefined;
                const window = widerWordWindow(call.args[1], injected, 3, resolve, undefined, true);
                return window && selectedChannelWindow(window) ? window : undefined;
            };
            const windowBorrow = portablePairs && borrowMode === undefined ? "bool" : borrow;
            streamLoops.push(...streamWordWindows(fn, prefix, windowBorrow, matchCursorWindow, definitions, statement, pairedWindows, streamArm && windowMode === undefined, orderedPairs));
            if (indexedWindows)
                streamLoops.push(...streamIndexedWordWindows(fn, prefix, windowBorrow, (call, resolve, pointer) => {
                    const window = matchWindow(call, resolve, pointer);
                    return window && (indexedWindowOption === "1" || portablePairs || window.start === 0 && window.taps >= 5) ? window : undefined;
                }, definitions, statement, pairedWindows, orderedIndexedWindows, indexedPairs));
        }
        if (streamRows && statement)
            streamLoops.push(...streamRowWordWindows(fn, prefix, balancedRows, (call, aliases) => {
                if (operation(call) !== "store" || call.typeArguments?.length)
                    return;
                const window = rowWordWindow(call.args[1], injected, aliases);
                if (!window || (defaultRows && (window.rows.length !== 5 || window.taps !== 5 || window.start !== 0 ||
                    (window.lane !== "u8" && (window.lane !== "i16" || !window.max)))))
                    return;
                return window;
            }, definitions, statement));
        if (streamGradient && statement)
            streamLoops.push(...streamWordGradients(fn, prefix, gradientWords, (call, aliases) => operation(call) === "store" && !call.typeArguments?.length ? wordGradient(call.args[1], injected, aliases) : undefined, definitions, statement));
        if (statement && streamBoxes && ["v128", "i16x8", "i32x4"].every(name => !seen.has(name))) {
            streamLoops.push(...streamWordBoxes(fn, prefix, Number(boxWidths), operation, call => laneOperation(call, injected)?.[0] ?? wordShift(call, injected), definitions, statement));
        }
        const adaptiveSaturation = streamArm && process.env["AS_SIMD_WORD_SAT_ADAPTIVE"] !== "0";
        const chooseSaturation = ({ bits, subtract, unsigned }) => unsigned ? undefined : saturationSchedule ?? (bits === 8 ? "always" : adaptiveSaturation ?
            engine === "wago" ? "wago-adaptive" : "adaptive" : engine === "wago" && subtract ? "always" : "pair");
        const chooseStreamSaturation = (sat) => {
            if (sat.unsigned)
                return streamUnsignedSaturation ? unsignedSchedule : undefined;
            if (!streamSaturation)
                return;
            if (saturationSchedule || !x64Saturation)
                return chooseSaturation(sat);
            if (process.env["AS_SIMD_WORD_SAT_MULTIPLY_MASK"] !== "0" &&
                (engine === "jsc" || engine === "v8" && !sat.subtract))
                return "multiply-mask-word";
            return engine !== "jsc" || (sat.bits === 8 && sat.subtract) ? "bound" : undefined;
        };
        const equalitySetting = process.env["AS_SIMD_WORD_EQUAL_RUNS"];
        const allSaturationScans = equalitySetting === "1";
        const tunedSaturationScan = equalitySetting === undefined && x64Saturation && engine === "v8" && saturationDefault;
        const scannedSaturationLoops = (allSaturationScans || tunedSaturationScan) &&
            process.env["AS_SIMD_BULK_MEMORY"] !== "0" ? new Set() : undefined;
        if ((streamSaturation || streamUnsignedSaturation) && statement)
            streamLoops.push(...streamWordSaturation(fn, prefix, chooseStreamSaturation, operation, call => laneOperation(call, injected)?.[0], definitions, statement, scannedSaturationLoops, tunedSaturationScan));
        if (((streamSaturation && x64IndexedSaturation) || streamUnsignedSaturation) && statement &&
            indexedOption !== "0" && !globalAliases?.has("usize")) {
            streamLoops.push(...streamIndexedWordSaturation(fn, prefix, sat => sat.unsigned ? streamUnsignedSaturation ? unsignedSchedule : undefined :
                streamSaturation ? x64IndexedSaturation : undefined, operation, call => laneOperation(call, injected)?.[0], definitions, statement, allSaturationScans ? scannedSaturationLoops : undefined));
        }
        if (extremaMode && extremaHelpers && statement)
            streamLoops.push(...streamWordExtrema(fn, prefix, extremaMode, extremaHelpers, injected, seen, definitions, statement));
        if (binaryMorphology && statement)
            streamLoops.push(...streamBinaryMorphology(fn, prefix, binaryWindow, definitions, statement, x64ThresholdWindows));
        if (runtimeWordMorphology && statement && !seen.has("i8x16") && !seen.has("v128") &&
            !globalAliases?.has("i8x16") && !globalAliases?.has("v128"))
            streamLoops.push(...streamRuntimeWordMorphology(fn, prefix, runtimeWordMorphology, call => laneOperation(call, injected)?.[0], definitions, statement));
        if (streamRoundedMasks && statement)
            streamLoops.push(...streamWordRoundedMasks(fn, prefix, call => operation(call) ?? laneOperation(call, injected)?.[0], definitions, statement));
        const streamLabels = packedLabelStreams &&
            ((name) => injected.includes(name) && !seen.has(name));
        if ((streamUnary || streamPredicates || streamClamp || streamLabels || cursorMaps || reverseStream || permutationStream ||
            streamFloatUnary || streamFloatBinary) && statement)
            streamLoops.push(...streamWordUnary(fn, prefix, { width: streamUnary ? unaryWidth : 0, schedule: unarySchedule }, streamFloatUnary ? floatUnaryWidth : 0, floatUnaryMemory, streamFloatBinary ? floatBinaryWidth : 0, floatBinaryMemory, floatBinaryPreset, scaleSchedule, !globalAliases?.has("usize") && (indexedStreams !== "predicate" || streamPredicates !== false) && indexedStreams, equalWordInputs, operation, call => laneOperation(call, injected)?.[0], call => findHelper(call, floatStreamHelpers), definitions, statement, { reverse: reverseStream, permutation: permutationStream,
                indexed: indexedOption !== "0" && !globalAliases?.has("usize") }, injected, streamSaturation && (streamArm || saturationSchedule !== undefined) &&
                (indexedSaturation === "1" || indexedSaturation === undefined && streamArm)
                ? chooseSaturation : undefined, cursorMaps, streamClamp ? { width: clampWidth, perChannelOnly: clampOption === undefined } : undefined, streamPredicates, streamLabels || undefined, scannedSaturationLoops));
        const mapCounts = populationHelpers && wordMapCounts(fn, injected, populationHelpers, seen, false);
        if (mapCounts)
            for (const [loop, count] of packedMeters?.get(fn) ?? []) {
                if (count.lanes && !seen.has("popcnt"))
                    mapCounts.set(loop, count);
            }
        const mapStores = fuseStores || mapCounts?.size ? new Map() : undefined;
        const useSlot = (local, call) => Node.createBinaryExpression(101, Node.createIdentifierExpression(slots.get(local), call.range), call, call.range);
        const rewrite = (node, previous, reuse, packed, pairInput, scalarFloats = tuneFloat || floatMode === "1", memoryMode = directFloatMemory) => {
            const comparison = (fullMasks || sampledMasks) && node instanceof BinaryExpression ? node : undefined;
            const fullComparison = comparison && fullIntegerComparison(comparison, injected, laneCall, sampledMasks, fullMasks);
            if (fullComparison)
                node = fullComparison.gather;
            if (node instanceof ReturnStatement &&
                node.value &&
                process.env["AS_SIMD_WORD_REDUCTIONS"] !== "0") {
                const returnType = ["i32", "u32"].find((type) => simpleType(fn.signature.returnType, type));
                const fold = returnType && wordReduction(node.value, injected, vectors);
                if (fold) {
                    const key = returnType + fold.body;
                    let name = helpers.get(key);
                    if (!name) {
                        name = prefix + helpers.size;
                        helpers.set(key, name);
                        definitions.push(`function ${name}(v: ${prefix}.Vector): ${returnType} { ${fold.body} }`);
                    }
                    node.value = Node.createCallExpression(Node.createIdentifierExpression(name, node.range), null, [fold.vector], node.range);
                }
            }
            if (!(node instanceof CallExpression))
                return;
            const equalityName = !previous && !pairInput && !reuse && node.expression instanceof IdentifierExpression &&
                unshadowed(node.expression) && !node.typeArguments?.length ? node.expression.text : undefined;
            const helperPlan = equalityName === undefined ? undefined : equalityHelpers?.get(equalityName);
            const helperEquality = helperPlan?.arity === node.args.length && node.args.slice(2).every(arg => arg instanceof IntegerLiteralExpression || arg instanceof IdentifierExpression && !ambiguous.has(arg.text) &&
                ["i32", "u32", "bool"].includes(scalars.get(arg.text) ?? "")) ? helperPlan : undefined;
            const equality = fullComparison?.operands ?? (helperEquality ? node.args.slice(0, 2) : undefined);
            const floatMemoryAllowed = scalarFloats && !observableScratch && (memoryMode === "store" || memoryMode === "direct");
            const storeOffset = node.args.length === 3 ? wordOffset(node.args[2], floatMemoryAllowed) : undefined;
            const offsetStore = storeOffset !== undefined ||
                (node.args.length === 3 && node.args[2] instanceof IntegerLiteralExpression &&
                    (packed || node.args[1] instanceof CallExpression && loadConstructor(node.args[1])));
            const access = laneMemory ? wordLaneMemory(node) : undefined;
            const laneStore = access?.store ? access : undefined;
            const fullStore = operation(node) === "store" && (node.args.length === 2 || offsetStore);
            const store = fullStore || !!laneStore;
            const wide = windows && fullStore && (windowMode === "wide-tree" || windowMode === "wide-load") &&
                widerWordWindow(node.args[1], injected);
            const countType = rangePopcount && node.expression instanceof IdentifierExpression &&
                node.expression.text === "popcnt" && node.args.length === 1 && node.args[0] instanceof CallExpression
                ? (node.typeArguments?.length
                    ? ["i32", "u32"].find(type => node.typeArguments?.length === 1 && simpleType(node.typeArguments[0], type))
                    : "i32")
                : undefined;
            const reductionCall = countType ? node.args[0] : node;
            const maskHelper = !pairInput ? findHelper(reductionCall, maskHelpers) : undefined;
            const bitwiseHelper = reduceLoads && !pairInput && !countType ? findHelper(node, scalarHelpers) : undefined;
            const bitwiseArg = node.args[0];
            const bitwise = bitwiseHelper && bitwiseHelper.returnType !== "bool" &&
                bitwiseHelper.params.length === 1 && !bitwiseHelper.writes.length &&
                (operation(bitwiseArg) === "load" || (bitwiseArg instanceof IdentifierExpression && packed?.has(bitwiseArg.text)))
                ? wordReduction(bitwiseHelper.result, injected, new Set(bitwiseHelper.params)) : undefined;
            const candidateSum = !pairInput && ((scalarReads && packed) || wideningHelpers) &&
                horizontalWordSum(maskHelper, injected) ? maskHelper : undefined;
            const sumArg = node.args[0];
            const sumInput = candidateSum && wideningHelpers && sumArg instanceof CallExpression
                ? widenedWordSumInput(sumArg, laneMethod, findHelper(sumArg, wideningHelpers)) : undefined;
            const wordSum = sumInput || (scalarReads && packed) ? candidateSum : undefined;
            const laneRead = scalarReads && packed && !pairInput ? wordLaneRead(node, injected) : undefined;
            const maskResult = maskHelper?.result;
            const helperReduce = maskResult instanceof CallExpression ? reduction(maskResult, injected) : undefined;
            const reduce = reduction(reductionCall, injected) ?? helperReduce;
            const maskTest = !countType && unshadowedSimd ? selectedTests?.get(node) : undefined;
            const maskInput = reductionCall.args[0];
            const selectedTest = maskTest && !(avoidBoxedMaskPatterns && maskTest.pattern &&
                maskTest.expected.some((expected, i) => expected !== maskTest.keep[i]) &&
                maskInput instanceof IdentifierExpression && !packed?.has(maskInput.text)) ? maskTest : undefined;
            if (countType && !reduce?.startsWith("bitmask"))
                return;
            const bitwiseOnWords = reduceLoads && packed && operations.has(operation(node) ?? "") &&
                node.args.some(arg => arg instanceof IdentifierExpression && packed.has(arg.text));
            const value = !equality && !store && !reduce && !bitwise && (pairInput || bitwiseOnWords || (standaloneValues || packedSumLocals) &&
                (operations.has(operation(node) ?? "") ||
                    laneCall(node) || laneInsert(node) || access || wordShift(node, injected) || unaryPermutation(node) ||
                    (packed && packedShuffle(node, vectors)) ||
                    (reuse !== undefined && standaloneShuffles && packedShuffle(node, vectors))));
            if (previous && !value)
                return;
            if (!equality && !store && !reduce && !value && !wordSum && !laneRead && !bitwise) {
                if (packed)
                    return;
                const shuffle = standaloneShuffles && packedShuffle(node);
                if (!shuffle)
                    return;
                const [lo, hi] = shuffle(["a.lo", "a.hi", "b.lo", "b.hi"]);
                const publish = shuffleScratch(shuffle.laneScratch);
                const body = `const lo: u64 = ${lo}; const hi: u64 = ${hi};
          ${prefix}.${publish}(hi); return new ${prefix}.Vector(lo, hi);`;
                const key = "shuffle" + body;
                if (tuneRoutingScratch && shuffle.byteRouting)
                    privateScratchHelpers.add(key);
                let name = helpers.get(key);
                if (!name) {
                    name = prefix + helpers.size;
                    helpers.set(key, name);
                    definitions.push(`function ${name}(a: ${prefix}.Vector, b: ${prefix}.Vector): ${prefix}.Vector { ${body} }`);
                }
                node.expression = Node.createIdentifierExpression(name, node.range);
                node.args = node.args.slice(0, 2);
                node.typeArguments = null;
                return;
            }
            const args = store ? [node.args[0]] : [];
            const argTypes = store ? ["usize"] : [];
            const steps = [];
            let mapLoads = mapStores && fullStore && !offsetStore && !wide ? [] : undefined;
            const packedLoads = packedMeter && mapLoads && memoryMode === "direct" ? [] : undefined;
            let mapSignedSaturation = false;
            const directFloatStore = fullStore && floatMemoryAllowed &&
                (!offsetStore || storeOffset !== undefined && storeOffset <= maxFloatOffset);
            const floats = fullStore && scalarFloats ? new FloatWords(steps, prefix, directFloatStore) : undefined;
            const floatLoads = floats && !observableScratch && !offsetStore && memoryMode === "profile" ? new Set() : undefined;
            const products = affineFusion
                ? new Map() : undefined;
            const shiftedProducts = shiftBroadcast
                ? new Map() : undefined;
            const clampSteps = uniformClamp ? new Map() : undefined;
            const halfwordSplat = (term, bindings) => {
                if (term instanceof CallExpression)
                    return term.args.length === 1 && laneCall(term)?.[0] === "splat<i16>";
                if (bindings || !(term instanceof IdentifierExpression))
                    return false;
                const local = halfwordSplats.get(term.text);
                return !!local && term.range.start >= local.declaration.range.end && term.range.end <= local.scope.range.end;
            };
            const literalSplat = (term, width) => {
                if (!(term instanceof CallExpression) || term.args.length !== 1)
                    return false;
                const op = laneCall(term)?.[0];
                if (op !== `splat<i${width}>` && op !== `splat<u${width}>`)
                    return false;
                const value = term.args[0];
                return value instanceof IntegerLiteralExpression ||
                    (value instanceof UnaryPrefixExpression && value.operator === 82 &&
                        value.operand instanceof IntegerLiteralExpression);
            };
            const signedSplatValue = (term, width) => {
                if (!(term instanceof CallExpression) || !literalSplat(term, width))
                    return;
                const value = term.args[0];
                const negative = value instanceof UnaryPrefixExpression;
                const literal = (negative ? value.operand : value);
                const amount = i64_to_f64(literal.value);
                if (!Number.isSafeInteger(amount))
                    return;
                const shift = 32 - Number(width);
                return ((negative ? -amount : amount) << shift) >> shift;
            };
            const packedLiteral = (value, width) => {
                const repeat = 0xffffffffffffffffn / ((1n << BigInt(width)) - 1n);
                return `u64(0x${(BigInt.asUintN(width, BigInt(value)) * repeat).toString(16)})`;
            };
            const multiply = (operands) => `${prefix}.multiplyBroadcast(${operands.join(", ")})`;
            let budget = 32, helperBudget = 96;
            let vectorOps = 0;
            let saturatingStore;
            let expandedVectorHelper = false;
            let priorResult;
            let usedPrior = false;
            let namedByteDot = false;
            let routedShuffle = false;
            let usedFloatNarrow = false;
            const scalarSeed = new Set();
            const scalarLocal = (operand) => operand instanceof IdentifierExpression && seen.has(operand.text) &&
                !ambiguous.has(operand.text) && !vectors.has(operand.text);
            function bindHelper(helper, call, bindings) {
                const words = new Map(helper.writes.map(({ name }) => [name, ""]));
                for (const [i, name] of helper.params.entries()) {
                    const word = match(call.args[i], bindings, true);
                    if (!word)
                        return;
                    words.set(name, word);
                }
                for (const { name, value } of helper.writes) {
                    const word = match(value, words, true);
                    if (!word)
                        return;
                    words.set(name, word);
                }
                return words;
            }
            const match = (expr, bindings, keepFloat = false) => {
                const word = emit(expr, bindings);
                if (word && !keepFloat)
                    floats?.pack(word);
                return word;
            };
            const emitMaskPredicate = (predicate) => {
                const left = match(predicate.operands[0]);
                if (!left)
                    return;
                let right = "";
                if (predicate.operands.length === 2) {
                    const value = match(predicate.operands[1]);
                    if (!value)
                        return;
                    right = value;
                }
                const name = "w" + steps.length;
                const lo = wordMaskPredicateHalf(predicate, left + "lo", right + "lo", 0);
                const hi = wordMaskPredicateHalf(predicate, left + "hi", right + "hi", 1);
                steps.push(`const ${name}lo = ${lo}; const ${name}hi = ${hi};`);
                return name;
            };
            const emitPredicate = (predicate, width, bindings) => {
                if (--helperBudget < 0)
                    return;
                let words;
                let render;
                if ("operation" in predicate) {
                    const children = predicate.children.map(child => emitPredicate(child, width, bindings));
                    if (children.some(child => child === undefined))
                        return;
                    words = children;
                    const op = predicate.operation;
                    render = parts => op === "not" ? `${parts[0]} ^ ${packedLiteral(2 ** (Number(width) - 1), Number(width))}` : combine(op, parts);
                }
                else {
                    const [a, b] = predicate.operands;
                    const first = match(a, bindings), second = first && match(b, bindings);
                    if (!first || !second)
                        return;
                    const { relation, type } = predicate;
                    const swap = relation === "gt" || relation === "le";
                    const equal = relation === "eq" || relation === "ne";
                    const invert = relation === "ne" || relation === "le" || relation === "ge" ? "bool" : "i32";
                    const leftBound = !equal && literalSplat(a, width);
                    if (leftBound || !equal && literalSplat(b, width)) {
                        words = leftBound ? [second, first] : [first, second];
                        const reverse = leftBound === swap ? "bool" : "i32";
                        render = parts => `${prefix}.uniformPredicateFlags<${type}, ${reverse}, ${invert}>(${parts.join(", ")})`;
                    }
                    else {
                        words = swap ? [second, first] : [first, second];
                        const method = equal ? "equalLaneFlags" : "lessLaneFlagsForCounter";
                        render = parts => `${prefix}.${method}<${type}, ${invert}>(${parts.join(", ")})`;
                    }
                }
                const name = "w" + steps.length;
                const word = (half) => render(words.map(value => value + half));
                steps.push(`const ${name}lo = ${word("lo")}; const ${name}hi = ${word("hi")};`);
                vectorOps++;
                return name;
            };
            const emitAbsoluteDifference = (a, b, type, bindings) => {
                const left = match(a, bindings);
                const right = left && match(b, bindings);
                if (!left || !right)
                    return;
                floats?.publish();
                const name = "w" + steps.length;
                steps.push(`const ${name}lo = ${prefix}.absoluteDifference<${type}>(${left}lo, ${left}hi, ${right}lo, ${right}hi); ` +
                    `const ${name}hi = ${prefix}.lane.take_hi();`);
                return name;
            };
            const residualOperand = (expr, width) => {
                if (expr instanceof IdentifierExpression)
                    return { read: expr, biased: false };
                if (!(expr instanceof CallExpression) || operation(expr) !== "xor" || expr.args.length !== 2)
                    return;
                const [read, sign] = expr.args;
                if (read instanceof IdentifierExpression && signedSplatValue(sign, width) === -(2 ** (Number(width) - 1)))
                    return { read, biased: true };
                return undefined;
            };
            const emit = (expr, bindings) => {
                if ((bindings ? --helperBudget : --budget) < 0)
                    return;
                const maskPredicate = expr === pairInput && predicateCaptures.get(expr);
                if (maskPredicate)
                    return emitMaskPredicate(maskPredicate);
                if (expr instanceof IdentifierExpression) {
                    const bound = bindings?.get(expr.text);
                    if (bound)
                        return bound;
                    const splat = globalSplats?.get(expr.text);
                    if (splat) {
                        const value = packedLiteral(splat.value, splat.width);
                        const name = "w" + steps.length;
                        steps.push(`const ${name}lo = ${value}; const ${name}hi = ${value};`);
                        ++vectorOps;
                        return name;
                    }
                    if (bindings)
                        return;
                }
                if (!bindings && affineSafe && packedProductConstants) {
                    const value = resolveProductScale(expr);
                    const literal = (expr instanceof IdentifierExpression && packedScales.has(expr.text) && value !== expr ||
                        expr === pairInput && expr instanceof CallExpression && productInitializers.has(expr)) &&
                        wordProductScale(value, affineLane, productConstructor);
                    if (literal) {
                        const [lo, hi] = packedProductScale(literal.width, literal.lanes);
                        const name = "w" + steps.length;
                        steps.push(`const ${name}lo = ${lo}; const ${name}hi = ${hi};`);
                        vectorOps++;
                        return name;
                    }
                }
                if (expr instanceof IdentifierExpression && vectors.has(expr.text)) {
                    if (priorResult && expr.text === previous?.local) {
                        usedPrior = true;
                        return priorResult;
                    }
                    const param = "p" + args.length, name = "w" + steps.length;
                    const pair = packed?.get(expr.text);
                    if (pair) {
                        const high = "p" + (args.length + 1);
                        args.push(Node.createIdentifierExpression(pair.lo, expr.range), Node.createIdentifierExpression(pair.hi, expr.range));
                        argTypes.push("u64", "u64");
                        steps.push(`const ${name}lo = ${param}; const ${name}hi = ${high};`);
                        return name;
                    }
                    args.push(expr);
                    argTypes.push(prefix + ".Vector");
                    steps.push(`const ${name}lo = ${param}.lo; const ${name}hi = ${param}.hi;`);
                    return name;
                }
                if (!(expr instanceof CallExpression))
                    return;
                if (affineSafe && !bindings) {
                    const factor = factorProducts && findProductSum(expr);
                    if (factor) {
                        const left = match(factor.left, bindings);
                        const right = left && match(factor.right, bindings);
                        if (!left || !right)
                            return;
                        floats?.publish();
                        const sum = "w" + steps.length;
                        const lane = `${prefix}.lane`;
                        steps.push(`const ${sum}lo = ${lane}.${factor.op}<i${factor.width}>(${left}lo, ${left}hi, ${right}lo, ${right}hi); ` +
                            `const ${sum}hi = ${lane}.take_hi();`);
                        const output = "w" + steps.length;
                        steps.push(emitWordIntegerProduct(factor, prefix, sum, output));
                        vectorOps += 3;
                        return output;
                    }
                    const plan = wordIntegerAffine(expr, affineLane, affineShift);
                    if (plan) {
                        const input = match(plan.input, bindings);
                        if (!input)
                            return;
                        floats?.publish();
                        const output = "w" + steps.length;
                        steps.push(emitWordIntegerAffine(plan, prefix, input, output));
                        vectorOps += plan.stages;
                        return output;
                    }
                }
                const permutation = unaryPermutation(expr, bindings);
                if (!permutation && (packed || store || reduce)) {
                    const helper = findHelper(expr, vectorHelpers ?? (packedSumLocals ? wideningHelpers : undefined), bindings);
                    if (helper) {
                        const words = bindHelper(helper, expr, bindings);
                        expandedVectorHelper = true;
                        return words && match(helper.result, words, true);
                    }
                }
                if (!bindings &&
                    expr.expression instanceof IdentifierExpression &&
                    !expr.typeArguments?.length &&
                    process.env["AS_SIMD_WORD_CONSTRUCTORS"] !== "0") {
                    const ns = expr.expression.text;
                    if ((packedLimits || packedFloatLimits) && !observableScratch && ns === "v128" &&
                        injected.includes(ns) && expr.args.length === 16) {
                        const bytes = expr.args.map(signedDotLiteral);
                        if (bytes.every(byte => byte !== undefined && byte >= -128 && byte <= 127)) {
                            const word = (at) => bytes.slice(at, at + 8).reduce((value, byte, i) => value | (BigInt(byte & 255) << BigInt(8 * i)), 0n);
                            const name = "w" + steps.length;
                            mapLoads = undefined;
                            steps.push(`const ${name}lo = u64(0x${word(0).toString(16)}); const ${name}hi = u64(0x${word(8).toString(16)});`);
                            return name;
                        }
                    }
                    if (injected.includes(ns) && /^i(?:8x16|16x8|32x4|64x2)$/.test(ns)) {
                        mapLoads = undefined;
                        const [type, count] = ns.split("x");
                        if (expr.args.length !== Number(count))
                            return;
                        const params = [];
                        for (const arg of expr.args) {
                            const constant = integerLaneLiteral(arg, type);
                            if (expr !== pairInput && !constant &&
                                !(arg instanceof IdentifierExpression &&
                                    scalars.get(arg.text) === type))
                                return;
                            params.push("p" + args.length);
                            args.push(arg);
                            argTypes.push(type);
                        }
                        const name = "w" + steps.length, ctor = prefix + "." + ns + "_swar";
                        floats?.publish();
                        steps.push(`const ${name}lo = ${ctor}(${params.join(", ")}); const ${name}hi = ${ctor}.take_hi();`);
                        return name;
                    }
                }
                const op = operation(expr);
                const load = !bindings && !wide ? loadConstructor(expr) : undefined;
                const laneAccess = laneMemory && !bindings && !wide ? wordLaneMemory(expr) : undefined;
                const laneLoad = laneAccess?.store === false ? laneAccess : undefined;
                const lane = laneCall(expr);
                const insert = !bindings && packed ? laneInsert(expr) : undefined;
                const pendingBytes = expr === pairInput ? laneStoreBytes.get(expr) : undefined;
                const share = (sharedShuffle === "1" || sharedShuffle === "share" ||
                    (shareLaneStores && pendingBytes !== undefined)) && !observableScratch;
                const shuffleVectors = bindings ? undefined : vectors;
                const shuffle = process.env["AS_SIMD_WORD_SHUFFLES"] !== "0" &&
                    (packedShuffle(expr, shuffleVectors, share, pendingBytes) ??
                        (pendingBytes === undefined ? undefined : packedShuffle(expr, shuffleVectors, share)));
                const shiftInput = expr.args[0];
                const lowerShift = standaloneValues || foldedWrapping || (automaticHelpers && bindings) ||
                    (shiftInput instanceof CallExpression && loadConstructor(shiftInput)) ||
                    (shiftInput instanceof IdentifierExpression && packed?.has(shiftInput.text) &&
                        (capturedShifts || constructorLocals.has(shiftInput.text)));
                const shift = (lowerShift || shiftBroadcast) && wordShift(expr, injected);
                if (!op && !load && !laneLoad && !lane && !insert && !shuffle && !shift && !permutation)
                    return;
                if (mapLoads && (shuffle || permutation || lane && !nontrappingMapLane.test(lane[0])))
                    mapLoads = undefined;
                if (op !== "load" && !load)
                    vectorOps++;
                const repair = repairedComparisons && wordRepairedCompare(expr, op, laneMethod, call => wordShift(call, injected));
                if (repair) {
                    const left = match(repair.left, bindings);
                    const right = left && match(repair.right, bindings);
                    if (!left || !right)
                        return;
                    const types = [repair.type, ...repair.flags.map(flag => flag ? "bool" : "i32")];
                    const words = repair.swap ? [right, left] : [left, right];
                    const args = words.flatMap(word => [word + "lo", word + "hi"]);
                    const name = "w" + steps.length;
                    mapLoads = undefined;
                    steps.push(`const ${name}lo = ${prefix}.repairedLess<${types.join(", ")}>(${args.join(", ")}); ` +
                        `const ${name}hi = ${prefix}.lane.take_hi();`);
                    return name;
                }
                if (wordQuarter && injected.includes("v128") &&
                    (op === "not" || op === "xor" || lane?.[0].startsWith("avgr<"))) {
                    const blend = packedQuarter(expr, operation, laneMethod);
                    if (blend) {
                        const left = match(blend.a, bindings);
                        const right = left && match(blend.b, bindings);
                        if (!left || !right)
                            return;
                        floats?.publish();
                        const name = "w" + steps.length;
                        const multiply = quarterOption === "multiply" ? "bool" : "i32";
                        steps.push(`const ${name}lo = ${prefix}.quarterBlend<${blend.type}, ${multiply}>(` +
                            `${left}lo, ${left}hi, ${right}lo, ${right}hi, ${blend.bias}); ` +
                            `const ${name}hi = ${prefix}.lane.take_hi();`);
                        return name;
                    }
                }
                if (wordDifferences && op === "bitselect" && expr.args.length === 3) {
                    const [whenTrue, whenFalse, predicate] = expr.args;
                    if (whenTrue instanceof CallExpression && whenFalse instanceof CallExpression && predicate instanceof CallExpression &&
                        whenTrue.args.length === 2 && whenFalse.args.length === 2 && predicate.args.length === 2) {
                        const comparison = /^(lt|le|gt|ge)<([iu](8|16|32))>$/.exec(laneMethod(predicate) ?? "");
                        if (comparison) {
                            const [, relation, type, width] = comparison;
                            const [a, b] = relation.startsWith("l") ? predicate.args : [...predicate.args].reverse();
                            const same = (left, right) => left instanceof IdentifierExpression &&
                                right instanceof IdentifierExpression && left.text === right.text;
                            const subtract = new RegExp(`^sub<[iu]${width}>$`);
                            if (a instanceof IdentifierExpression && b instanceof IdentifierExpression &&
                                subtract.test(laneMethod(whenTrue) ?? "") && subtract.test(laneMethod(whenFalse) ?? "") &&
                                same(whenTrue.args[0], b) && same(whenTrue.args[1], a) &&
                                same(whenFalse.args[0], a) && same(whenFalse.args[1], b)) {
                                vectorOps += 3;
                                return emitAbsoluteDifference(a, b, type, bindings);
                            }
                        }
                    }
                }
                if (wordDifferences && op === "or" && expr.args.length === 2) {
                    const [forward, reverse] = expr.args;
                    if (forward instanceof CallExpression && reverse instanceof CallExpression) {
                        const method = laneMethod(forward);
                        const type = method === "sub_sat<u8>" ? "u8" : method === "sub_sat<u16>" ? "u16" : undefined;
                        if (type && laneMethod(reverse) === method && forward.args.length === 2 && reverse.args.length === 2) {
                            const width = type.slice(1);
                            const [a, b] = forward.args.map(arg => residualOperand(arg, width));
                            const [c, d] = reverse.args.map(arg => residualOperand(arg, width));
                            if (a && b && c && d && a.biased === b.biased && a.biased === c.biased && a.biased === d.biased &&
                                a.read.text === d.read.text && b.read.text === c.read.text) {
                                vectorOps += 2;
                                return emitAbsoluteDifference(a.read, b.read, a.biased ? "i" + width : type, bindings);
                            }
                        }
                    }
                }
                let low, high;
                let mapLoad;
                let publishI32 = false;
                let shuffleLaneScratch;
                if (op === "load" &&
                    (expr.args.length === 1 || expr.args.length === 2)) {
                    if (bindings)
                        return;
                    const ptr = expr.args[0];
                    if (expr !== pairInput && (indexed
                        ? !pureAddress(ptr, pointers, scaledIndices)
                        : !(ptr instanceof IdentifierExpression && pointers.has(ptr.text))))
                        return;
                    const base = wide ? "p1" : "p" + args.length;
                    low = `${prefix}.low(${base})`;
                    high = `${prefix}.high(${base})`;
                    if (!wide || args.length === 1) {
                        if (mapLoads && expr.args.length === 1)
                            mapLoad = args.length;
                        else
                            mapLoads = undefined;
                        args.push(ptr);
                        argTypes.push("usize");
                    }
                    let immediate = 0;
                    if (expr.args.length === 2) {
                        const offset = expr.args[1];
                        if (!(offset instanceof IntegerLiteralExpression))
                            return;
                        immediate = wordOffset(offset, directFloatStore && memoryMode === "direct");
                        if (immediate !== undefined) {
                            low = `ASC_FEATURE_THREADS ? ${prefix}.lane.load(${base}, ${immediate}) : load<u64>(${base}, ${immediate})`;
                            high = `ASC_FEATURE_THREADS ? ${prefix}.lane.take_hi() : load<u64>(${base}, ${immediate + 8})`;
                        }
                        else {
                            low = `${prefix}.lane.load(${base}, p${args.length})`;
                            high = `${prefix}.lane.take_hi()`;
                            args.push(offset);
                            argTypes.push("usize");
                        }
                    }
                    if (floatLoads && !wide && expr.args.length === 1)
                        floatLoads.add("w" + steps.length);
                    if (floats && directFloatStore && memoryMode === "direct" && !wide &&
                        immediate !== undefined && immediate <= maxFloatOffset) {
                        floats.publish();
                        mapLoads = undefined;
                        packedLoads?.push({ argument: args.length - 1, offset: immediate });
                        return floats.load(base, immediate, low, high);
                    }
                }
                else if (load) {
                    const [ptr, offset] = expr.args;
                    if (expr !== pairInput && !(store && expr === node.args[1]) && (indexed ? !pureAddress(ptr, pointers) : !(ptr instanceof IdentifierExpression && pointers.has(ptr.text))))
                        return;
                    mapLoads = undefined;
                    const base = `p${args.length}`;
                    args.push(ptr);
                    argTypes.push("usize");
                    const immediate = offset ? wordOffset(offset) : 0;
                    if (load.bytes && immediate !== undefined) {
                        const bytes = immediate === 0 ? `${prefix}.low(${base})` : `load<u64>(${base}, ${immediate})`;
                        low = `${prefix}.widenLoadedBytes<${load.bytes}>(${bytes})`;
                    }
                    else {
                        const params = expr.args.slice(1).map(arg => {
                            const param = `p${args.length}`;
                            args.push(arg);
                            argTypes.push(load.immediateType);
                            return param;
                        });
                        low = `${prefix}.lane.${load.method}(${[base, ...params].join(", ")})`;
                    }
                    high = `${prefix}.lane.take_hi()`;
                }
                else if (laneLoad) {
                    const { ptr, input, type, immediate, alignment, half, width, shift } = laneLoad;
                    if (expr !== pairInput && !pureAddress(ptr, pointers))
                        return;
                    const base = `p${args.length}`;
                    args.push(ptr);
                    argTypes.push("usize");
                    mapLoads = undefined;
                    const word = match(input);
                    if (!word)
                        return;
                    const loaded = `u64(load<${type}>(${base}, ${immediate}, ${alignment}))`;
                    const mask = ((1n << BigInt(width)) - 1n) << BigInt(shift);
                    const replaced = width === 64 ? loaded :
                        `((${word}${half} & ~u64(0x${mask.toString(16)})) | (${loaded} << ${shift}))`;
                    low = half === "lo" ? replaced : word + "lo";
                    high = half === "hi" ? replaced : word + "hi";
                }
                else if (insert) {
                    mapLoads = undefined;
                    const { input, value } = insert;
                    if (!(value instanceof IntegerLiteralExpression || value instanceof FloatLiteralExpression ||
                        scalarLocal(value)))
                        return;
                    if (input instanceof CallExpression && laneCall(input)?.[0] === `splat<${insert.type}>` &&
                        scalarLocal(input.args[0]))
                        scalarSeed.add(input);
                    const word = match(input);
                    if (!word)
                        return;
                    const scalar = "p" + args.length;
                    args.push(value);
                    argTypes.push(insert.type);
                    low = `${prefix}.lane.replace_lane<${insert.type}>(${word}lo, ${word}hi, ${insert.lane}, ${scalar})`;
                    high = prefix + ".lane.take_hi()";
                }
                else if (permutation) {
                    if (pairInput && permutation.laneScratch)
                        return;
                    const word = match(expr.args[0], bindings);
                    if (!word)
                        return;
                    [low, high] = permutation([word + "lo", word + "hi"]);
                    shuffleLaneScratch = permutation.laneScratch;
                }
                else if (shuffle) {
                    if (pairInput && shuffle.laneScratch && !laneLocals)
                        return;
                    const a = match(expr.args[0], bindings);
                    const b = match(expr.args[1], bindings);
                    if (!a || !b)
                        return;
                    const words = [a + "lo", a + "hi", b + "lo", b + "hi"];
                    const name = "part" + steps.length;
                    const shared = shuffle.shared?.(words, name);
                    if (shared) {
                        steps.push(`const ${name} = ${shared.gather};`);
                        [low, high] = shared.halves;
                    }
                    else
                        [low, high] = shuffle(words);
                    shuffleLaneScratch = shuffle.laneScratch;
                    routedShuffle ||= shuffle.byteRouting === true;
                }
                else if (shift) {
                    const word = match(expr.args[0], bindings);
                    const amount = expr.args[1];
                    if (!word)
                        return;
                    const product = /^(?:shl|shr)<[iu]16>$/.test(shift) ? shiftedProducts?.get(expr.args[0]) : undefined;
                    const distance = product && signedDotLiteral(amount);
                    if (product && distance !== undefined) {
                        steps[product.index] = "";
                        const type = shift.slice(4, -1);
                        const direction = shift.startsWith("shl") ? "bool" : "i32";
                        low = `${prefix}.affineBroadcastShift<${type}, ${direction}>(` +
                            `${product.operands.join(", ")}, ${distance & 15})`;
                    }
                    else {
                        if (!lowerShift || !(amount instanceof IntegerLiteralExpression ||
                            (!bindings && amount instanceof IdentifierExpression && scalars.get(amount.text) === "i32")))
                            return;
                        low = `${prefix}.lane.${shift}(${word}lo, ${word}hi, p${args.length})`;
                        args.push(amount);
                        argTypes.push("i32");
                    }
                    high = prefix + ".lane.take_hi()";
                }
                else if (lane || widePopcounts?.has(expr)) {
                    const wideCount = widePopcounts?.get(expr);
                    const counted = wideCount ?? (pairwisePopcount ? groupedWordPopcount(expr, laneMethod)?.input : undefined);
                    if (counted) {
                        const input = match(counted, bindings);
                        if (!input)
                            return;
                        floats?.publish();
                        const name = "w" + steps.length;
                        steps.push(`const ${name}lo = ${prefix}.pairwisePopcount${wideCount ? 64 : 32}(${input}lo, ${input}hi); ` +
                            `const ${name}hi = ${prefix}.lane.take_hi();`);
                        return name;
                    }
                    if (!lane)
                        return;
                    const [method, arity, scalar] = lane;
                    if (arity !== expr.args.length)
                        return;
                    const channelLabel = foldChannelLabels && !bindings && wordChannelLabel(expr, method, laneMethod, name => injected.includes(name) && !seen.has(name));
                    if (channelLabel) {
                        const value = match(channelLabel.input);
                        if (!value)
                            return;
                        floats?.publish();
                        const name = "w" + steps.length;
                        steps.push(`const ${name}lo = ${channelLabelWord(channelLabel, prefix, value + "lo", 0)}; ` +
                            `const ${name}hi = ${channelLabelWord(channelLabel, prefix, value + "hi", 64 / channelLabel.bits)}; ` +
                            `${prefix}.publishLanePair<u${channelLabel.bits}>(${name}lo, ${name}hi);`);
                        vectorOps++;
                        return name;
                    }
                    const productInputs = !bindings && byteProducts.get(expr);
                    if (productInputs) {
                        const [a, b] = productInputs;
                        const left = match(a);
                        if (!left)
                            return;
                        const right = a.text === b.text ? left : match(b);
                        if (!right)
                            return;
                        floats?.publish();
                        const name = "w" + steps.length;
                        steps.push(`const ${name}lo = ${prefix}.pairedByteProducts(${left}lo, ${left}hi, ${right}lo, ${right}hi); ` +
                            `const ${name}hi = ${prefix}.lane.take_hi();`);
                        return name;
                    }
                    if (floatNarrow && floats && method.startsWith("narrow<")) {
                        const plan = floatNarrowPack(expr, laneMethod, call => findHelper(call, vectorHelpers, bindings));
                        if (plan) {
                            const codes = [];
                            for (const { value, fromUnsigned, round, binding } of plan.conversions) {
                                const words = binding ? bindHelper(binding.helper, binding.call, bindings) : bindings;
                                if (binding && !words)
                                    return;
                                const result = match(value, words, true);
                                if (!result)
                                    return;
                                for (const input of floats.lanes(result, "f32")) {
                                    const rounded = round && round !== "trunc" ? `${round}<f32>(${input})` : input;
                                    const code = fromUnsigned ? `i32(u32(${rounded}))` : `i32(${rounded})`;
                                    codes.push(`${prefix}.FloatOps.narrowCode<${plan.type}>(${code})`);
                                }
                            }
                            floats.reusedArithmetic = true;
                            floats.publish();
                            usedFloatNarrow = true;
                            const name = "w" + steps.length;
                            const lanes = 64 / plan.width;
                            const pack = (start) => codes.slice(start, start + lanes)
                                .map((code, i) => `(${code} << ${i * plan.width})`).join(" | ");
                            steps.push(`const ${name}lo = ${pack(0)}; const ${name}hi = ${pack(lanes)}; ${prefix}.remember(${name}hi);`);
                            vectorOps++;
                            return name;
                        }
                    }
                    const counter = predicateCounters && counterUpdate(expr, laneCall);
                    if (counter) {
                        const { predicateFirst, predicate, width, increment } = counter;
                        let flags = predicateFirst ? emitPredicate(predicate, width, bindings) : undefined;
                        if (predicateFirst && !flags)
                            return;
                        const value = match(counter.value, bindings);
                        if (!value)
                            return;
                        flags ??= emitPredicate(predicate, width, bindings);
                        if (!flags)
                            return;
                        const name = "w" + steps.length;
                        const bounded = !!packed && counter.value instanceof IdentifierExpression &&
                            packed.has(counter.value.text) && boundedCounters?.has(expr);
                        floats?.publish();
                        steps.push(`const ${name}lo = ${prefix}.accumulateLaneFlags<u${width}, ${increment ? "bool" : "i32"}${bounded ? ", bool" : ""}>` +
                            `(${value}lo, ${value}hi, ${flags}lo, ${flags}hi); const ${name}hi = ${prefix}.lane.take_hi();`);
                        return name;
                    }
                    if (method === "swizzle" && !bindings && injected.includes("i8x16") && !seen.has("i8x16") &&
                        process.env["AS_SIMD_WORD_NIBBLE_LOOKUP"] !== "0") {
                        const [table, indices] = expr.args;
                        const plan = planNibbleLookup(table);
                        if (plan) {
                            if (observableScratch && !match(table))
                                return;
                            let bounded = false;
                            let shift = 0;
                            let source = indices;
                            if (indices instanceof CallExpression && indices.args.length === 2 && !seen.has("v128")) {
                                if (injected.includes("v128") && operation(indices) === "and") {
                                    bounded = indices.args.some(arg => {
                                        const mask = signedSplatValue(arg, "8");
                                        return mask !== undefined && mask >= 0 && mask <= 15;
                                    });
                                }
                                else if (wordShift(indices, injected) === "shr<u8>") {
                                    const amount = signedDotLiteral(indices.args[1]);
                                    if (amount !== undefined && (amount & 7) >= 4) {
                                        bounded = true;
                                        shift = amount & 7;
                                        source = indices.args[0];
                                    }
                                }
                            }
                            const input = match(source);
                            if (!input)
                                return;
                            floats?.publish();
                            const name = "w" + steps.length;
                            steps.push(`${packedNibbleLookup(plan, input + "lo", name + "lo", bounded, shift)} ` +
                                `${packedNibbleLookup(plan, input + "hi", name + "hi", bounded, shift)} ` +
                                `${prefix}.publishLanePair<i8>(${name}lo, ${name}hi);`);
                            return name;
                        }
                    }
                    const gainType = (saturatingGain === "1" || saturatingGain === "all") &&
                        /^add_sat<([iu](?:8|16))>$/.exec(method)?.[1];
                    if (gainType) {
                        const sameInput = (call) => {
                            const [a, c] = call.args;
                            return call.args.length === 2 && a instanceof IdentifierExpression &&
                                c instanceof IdentifierExpression && a.text === c.text ? a : undefined;
                        };
                        const [a, c] = expr.args;
                        const double = sameInput(expr);
                        const first = !double && a instanceof CallExpression && laneMethod(a) === method && sameInput(a);
                        const second = first && c instanceof CallExpression && laneMethod(c) === method && sameInput(c);
                        const input = double || (first && second && first.text === second.text ? first : undefined);
                        if (input && (!double || gainType.startsWith("u") || saturatingGain === "all")) {
                            const word = match(input, bindings);
                            if (!word)
                                return;
                            floats?.publish();
                            const name = "w" + steps.length;
                            steps.push(`const ${name}lo = ${prefix}.saturatingGain<${gainType}, ${double ? "i32" : "bool"}>(${word}lo, ${word}hi); ` +
                                `const ${name}hi = ${prefix}.lane.take_hi();`);
                            return name;
                        }
                    }
                    if (wordDifferences && /^sub<[iu](8|16|32)>$/.test(method)) {
                        const [maximum, minimum] = expr.args;
                        if (maximum instanceof CallExpression && minimum instanceof CallExpression &&
                            maximum.args.length === 2 && minimum.args.length === 2) {
                            const type = /^max<([iu](?:8|16|32))>$/.exec(laneMethod(maximum) ?? "")?.[1];
                            const [a, b] = maximum.args, [c, d] = minimum.args;
                            if (type?.slice(1) === method.slice(5, -1) && laneMethod(minimum) === `min<${type}>` &&
                                a instanceof IdentifierExpression && b instanceof IdentifierExpression &&
                                c instanceof IdentifierExpression && d instanceof IdentifierExpression &&
                                ((a.text === c.text && b.text === d.text) || (a.text === d.text && b.text === c.text))) {
                                return emitAbsoluteDifference(a, b, type, bindings);
                            }
                        }
                    }
                    const floating = floats && floatOperation(method);
                    const constructors = injected.includes("i16x8") && process.env["AS_SIMD_WORD_CONSTRUCTORS"] !== "0" && !bindings;
                    const dotWeights = (candidate) => candidate instanceof CallExpression
                        ? halfwordDotWeights(candidate, laneCall(candidate)?.[0] === "splat<i16>", constructors)
                        : undefined;
                    if (q15Constant && method === "q15mulr_sat<i16>") {
                        const leftGains = dotWeights(expr.args[0]);
                        const gains = leftGains ?? dotWeights(expr.args[1]);
                        if (gains) {
                            const left = match(expr.args[0], bindings);
                            const right = left && match(expr.args[1], bindings);
                            if (!left || !right)
                                return;
                            const input = leftGains ? right : left;
                            const [even, odd] = gains;
                            const schedule = even === odd ? "q15Broadcast" : "q15Alternating";
                            const coefficients = even === odd ? String(even) : `${even}, ${odd}`;
                            floats?.publish();
                            const name = "w" + steps.length;
                            steps.push(`const ${name}lo = ${prefix}.${schedule}(${input}lo, ${input}hi, ${coefficients}); ` +
                                `const ${name}hi = ${prefix}.lane.take_hi();`);
                            return name;
                        }
                    }
                    const dotWithBias = (candidate) => {
                        if (!(candidate instanceof CallExpression))
                            return;
                        const operation = laneCall(candidate)?.[0];
                        if (operation === "dot<i16>" && candidate.args.length === 2)
                            return { dot: candidate, offset: 0 };
                        if ((operation !== "add<i32>" && operation !== "sub<i32>") || candidate.args.length !== 2)
                            return;
                        const [dot, bias] = candidate.args;
                        if (!(dot instanceof CallExpression) || laneCall(dot)?.[0] !== "dot<i16>" ||
                            dot.args.length !== 2 || !(bias instanceof CallExpression) ||
                            laneCall(bias)?.[0] !== "splat<i32>" || bias.args.length !== 1)
                            return;
                        const offset = signedDotLiteral(bias.args[0]);
                        if (offset !== undefined)
                            return { dot, offset: operation === "sub<i32>" ? -offset : offset };
                        return undefined;
                    };
                    if (gatherShifts && method === "narrow<i32>") {
                        const provenShift = (candidate) => {
                            if (!(candidate instanceof CallExpression) || wordShift(candidate, injected) !== "shr<i32>")
                                return;
                            const [input, amount] = candidate.args;
                            if (!(amount instanceof IntegerLiteralExpression))
                                return;
                            const shift = i64_to_f64(amount.value) & 31;
                            if (shift === 16)
                                return { input, shift };
                            if (shift > 16)
                                return;
                            const plan = dotWithBias(input);
                            if (!plan)
                                return;
                            const weights = dotWeights(plan.dot.args[0]) ?? dotWeights(plan.dot.args[1]);
                            if (!weights)
                                return;
                            let low = plan.offset, high = plan.offset;
                            for (const weight of weights) {
                                low += Math.min(-32768 * weight, 32767 * weight);
                                high += Math.max(-32768 * weight, 32767 * weight);
                            }
                            if (low >= -0x80000000 && high <= 0x7fffffff &&
                                Math.floor(low / 2 ** shift) >= -32768 && Math.floor(high / 2 ** shift) <= 32767)
                                return { input, shift };
                            return undefined;
                        };
                        const leftShift = provenShift(expr.args[0]);
                        const rightShift = leftShift && provenShift(expr.args[1]);
                        if (leftShift && rightShift) {
                            const left = match(leftShift.input, bindings);
                            if (!left)
                                return;
                            floats?.publish();
                            steps.push(`${prefix}.rememberNarrowShift(${left}hi, ${leftShift.shift});`);
                            const right = match(rightShift.input, bindings);
                            if (!right)
                                return;
                            floats?.publish();
                            const name = "w" + steps.length;
                            steps.push(`${prefix}.rememberNarrowShift(${right}hi, ${rightShift.shift}); ` +
                                `const ${name}lo = ${prefix}.gatherShiftedNarrow32(${left}lo, ${left}hi, ${right}lo, ${right}hi, ` +
                                `${leftShift.shift}, ${rightShift.shift}); const ${name}hi = ${prefix}.lane.take_hi();`);
                            return name;
                        }
                    }
                    let dot;
                    let dotBias = 0;
                    if (boundedDots && method === "dot<i16>" && !bindings) {
                        for (const [input, coeff] of [expr.args, [expr.args[1], expr.args[0]]]) {
                            if (!(coeff instanceof CallExpression))
                                continue;
                            const local = input instanceof IdentifierExpression ? boundedLocals.get(input.text) : undefined;
                            const scope = input instanceof IdentifierExpression ? vectorScopes.get(input.text) : undefined;
                            const bound = local && scope && input.range.start >= local.declaration.range.end &&
                                input.range.end <= scope.range.end ? local.bound : unsignedHalfwordBound(input);
                            if (bound === undefined)
                                continue;
                            const weights = halfwordCoefficients(coeff, laneCall(coeff)?.[0] === "splat<i16>", constructors);
                            const plan = weights && boundedHalfwordDot(weights, bound);
                            if (!plan)
                                continue;
                            const left = match(expr.args[0], bindings);
                            const right = left && match(expr.args[1], bindings);
                            if (!left || !right)
                                return;
                            const word = input === expr.args[0] ? left : right;
                            floats?.publish();
                            const name = "w" + steps.length;
                            steps.push(`const ${name}lo: u64 = ${packedBoundedDot(word + "lo", plan[0], plan[1])}; ` +
                                `const ${name}hi: u64 = ${packedBoundedDot(word + "hi", plan[2], plan[3])}; ` +
                                `${prefix}.publishLanePair<u32>(${name}lo, ${name}hi);`);
                            return name;
                        }
                    }
                    if (halfwordDots && method === "dot<i16>") {
                        dot = expr;
                    }
                    else if (halfwordDotBias && (method === "add<i32>" || method === "sub<i32>")) {
                        const plan = dotWithBias(expr);
                        if (plan)
                            ({ dot, offset: dotBias } = plan);
                    }
                    if (dot) {
                        const leftWeights = dotWeights(dot.args[0]);
                        const plan = leftWeights ?? dotWeights(dot.args[1]);
                        if (plan) {
                            const left = match(dot.args[0], bindings);
                            const right = left && match(dot.args[1], bindings);
                            if (!left || !right)
                                return;
                            const input = leftWeights ? right : left;
                            floats?.publish();
                            const name = "w" + steps.length;
                            const lo = packedHalfwordDot(plan, input + "lo", name + "a", prefix, dotBias);
                            const hi = packedHalfwordDot(plan, input + "hi", name + "b", prefix, dotBias);
                            steps.push(`${lo.steps} ${hi.steps} const ${name}lo = ${lo.value}; const ${name}hi = ${hi.value}; ` +
                                `${prefix}.publishLanePair<u32>(${name}lo, ${name}hi);`);
                            return name;
                        }
                    }
                    if (byteDots && method === "narrow<i32>") {
                        const dot = narrowedByteDot(expr.args, call => laneCall(call)?.[0], injected.includes("i16x8"), bindings ? undefined : reference => byteDotLocals.get(reference.text)?.weights);
                        if (dot) {
                            const input = match(dot.source, bindings);
                            if (!input)
                                return;
                            namedByteDot ||= dot.named;
                            floats?.publish();
                            const name = "w" + steps.length;
                            const lo = packedByteDotHalf(dot.plan[0], input + "lo", name + "lo", "u16", prefix);
                            const hi = packedByteDotHalf(dot.plan[1], input + "hi", name + "hi", "u16", prefix);
                            steps.push(`${lo.steps} ${hi.steps} const ${name}lo = ${lo.value}; const ${name}hi = ${hi.value}; ` +
                                `${prefix}.remember_i32x4_high(u64(u32(i32(i16(${name}hi >> 32)))) | ` +
                                `(u64(u32(i32(i16(${name}hi >> 48)))) << 32)); ` +
                                `${prefix}.publishLanePair<u16>(${name}lo, ${name}hi);`);
                            return name;
                        }
                    }
                    if (byteDots && (method === "relaxed_dot<i8>" || method === "relaxed_dot_add<i8>")) {
                        const accumulating = method === "relaxed_dot_add<i8>";
                        const coeff = expr.args[1];
                        if (coeff instanceof CallExpression) {
                            const plan = constantByteDot(coeff, accumulating ? 4 : 2, laneCall(coeff)?.[0] === "splat<i8>", injected.includes("i8x16") && process.env["AS_SIMD_WORD_CONSTRUCTORS"] !== "0" && !bindings);
                            if (plan) {
                                const input = match(expr.args[0], bindings);
                                const weights = input && match(coeff, bindings);
                                const acc = weights && accumulating ? match(expr.args[2], bindings) : undefined;
                                if (!input || !weights || (accumulating && !acc))
                                    return;
                                floats?.publish();
                                const name = "w" + steps.length;
                                const type = accumulating ? "u32" : "u16";
                                const write = (half, index) => {
                                    const dot = packedByteDotHalf(plan[index], input + half, name + half, type, prefix);
                                    if (!acc)
                                        return `${dot.steps} const ${name}${half} = ${dot.value};`;
                                    const dotResult = name + half + "dot";
                                    return `${dot.steps} const ${dotResult} = ${dot.value}; ` +
                                        `const ${name}${half} = ${packedAdd32([dotResult, acc + half], true)};`;
                                };
                                steps.push(`${write("lo", 0)} ${write("hi", 1)} ` +
                                    `${prefix}.publishLanePair<${type}>(${name}lo, ${name}hi);`);
                                return name;
                            }
                        }
                    }
                    const operands = [];
                    let terms = expr.args;
                    if (!bindings && packed && method === "add<i32>" &&
                        (add32 === "lanes" || add32 === "carry" || add32 === "fused")) {
                        const flattened = expr.args.flatMap(term => term instanceof CallExpression && term.args.length === 2 &&
                            laneCall(term)?.[0] === method ? term.args : [term]);
                        if (flattened.length === 3 && flattened.every(term => term instanceof IdentifierExpression && packed.has(term.text)))
                            terms = flattened;
                        publishI32 = add32 !== "fused" || terms !== expr.args;
                    }
                    if (scalar) {
                        const literal = expr.args[0];
                        const word = literal instanceof CallExpression && literal.expression instanceof IdentifierExpression &&
                            (literal.expression.text === "i64" || literal.expression.text === "u64") &&
                            literal.args.length === 1 && !literal.typeArguments?.length ? literal.args[0] : literal;
                        const globalWord = /^splat<[iu]64>$/.test(method) && word instanceof IdentifierExpression &&
                            unshadowed(word, bindings) ? wordConstants.get(word.text) : undefined;
                        const halfword = !bindings && halfwordScalars && method === "splat<i16>" &&
                            literal instanceof IdentifierExpression && halfwords.get(literal.text);
                        const localHalfword = halfword && literal.range.start >= halfword.declared.range.end &&
                            literal.range.end <= halfword.scope.range.end;
                        const integerSplat = /^splat<([iu](?:8|16|32|64))>$/.exec(method);
                        const laneLiteral = integerSplat && integerLaneLiteral(literal, integerSplat[1]);
                        const negativeLiteral = literal instanceof UnaryPrefixExpression && literal.operator === 82 &&
                            ((floating && literal.operand instanceof FloatLiteralExpression) ||
                                ((floating || bindings) && literal.operand instanceof IntegerLiteralExpression));
                        if (expr !== pairInput && !scalarSeed.has(expr) && !(literal instanceof IntegerLiteralExpression ||
                            literal instanceof FloatLiteralExpression ||
                            globalWord ||
                            laneLiteral ||
                            negativeLiteral ||
                            localHalfword ||
                            (!bindings && literal instanceof IdentifierExpression &&
                                scalars.get(literal.text) === scalar)))
                            return;
                        operands.push("p" + args.length);
                        args.push(globalWord ? Node.createIntegerLiteralExpression(globalWord.value, literal.range) : literal);
                        argTypes.push(scalar);
                        if (floats && floating)
                            return floats.write(floating.type, false, () => operands[0]);
                    }
                    else {
                        if (floats && floating) {
                            for (const child of terms) {
                                const value = match(child, bindings, true);
                                if (!value)
                                    return;
                                operands.push(value);
                            }
                            return floats.evaluate(floating.type, floating.name, operands);
                        }
                        for (const child of terms) {
                            const value = match(child, bindings);
                            if (!value)
                                return;
                            operands.push(value + "lo", value + "hi");
                        }
                    }
                    floats?.publish();
                    if (publishI32) {
                        low = packedAdd32(operands.filter((_, i) => i % 2 === 0), add32 === "carry");
                        high = packedAdd32(operands.filter((_, i) => i % 2 !== 0), add32 === "carry");
                    }
                    else {
                        mapSignedSaturation ||= !!mapLoads && /^(?:add|sub)_sat<i(?:8|16)>$/.test(method);
                        const broadcast = broadcastMultiply && method === "mul<i16>"
                            ? terms.findIndex(term => halfwordSplat(term, bindings)) : -1;
                        const bias = affineFusion && method === "add<i16>"
                            ? terms.findIndex(term => halfwordSplat(term, bindings)) : -1;
                        const product = bias >= 0 && products?.get(terms[1 - bias]);
                        const residual = residualFusion && (method === "add<i16>" || method === "sub<i16>") &&
                            products?.get(terms[1]);
                        const addSat = saturatingAdds && /^add_sat<u(?:8|16)>$/.test(method);
                        const subSat = packedCore && /^sub_sat<u(?:8|16)>$/.test(method);
                        const constantSignedSat = (uniformSaturation || (armSignedBias &&
                            (engine === "v8" || engine === "wago" || (engine === "jsc" && method.endsWith("<i16>"))))) &&
                            /^(add|sub)_sat<i(?:8|16)>$/.test(method);
                        const satType = (uniformSaturation && (addSat || subSat)) || constantSignedSat
                            ? method.slice(method.indexOf("<") + 1, -1) : "";
                        const subtractSat = method.startsWith("sub_sat");
                        const satBound = satType ? terms.findIndex((term, i) => (!subtractSat || i === 1) && (constantSignedSat
                            ? signedSplatValue(term, satType.slice(1)) !== undefined
                            : literalSplat(term, satType.slice(1)))) : -1;
                        const byteExtremum = byteExtrema && /^m(?:ax|in)<u8>$/.test(method);
                        const minMax = packedComparisons && !(byteExtremaSetting === "0" && method.endsWith("<u8>")) &&
                            /^(max|min)<([iu](?:8|16|32))>$/.exec(method);
                        const uniform = (uniformExtrema || uniformClamp) && minMax
                            ? terms.findIndex(term => literalSplat(term, minMax[2].slice(1))) : -1;
                        const comparison = packedComparisons && /^(lt|le|gt|ge)<([iu](8|16|32))>$/.exec(method);
                        const bound = comparison ? terms.findIndex(term => literalSplat(term, comparison[3])) : -1;
                        let helper = "lane." + method;
                        const signedSat = /^(add|sub)_sat<i(?:8|16)>$/.test(method);
                        const directSatStore = signedSat && store && !offsetStore && !wide && expr === node.args[1] && satBound < 0;
                        const preferStore = directSatStore && method.endsWith("<i16>") &&
                            (!subtractSat || engine !== "wago") && node.args[0] instanceof IdentifierExpression &&
                            terms.every(term => term instanceof CallExpression && operation(term) === "load" &&
                                term.args.length === 1 && term.args[0] instanceof IdentifierExpression);
                        const satSchedule = signedSaturation ?? (tuneSignedSaturation ? preferStore ? "store" : "1" : "0");
                        if (satSchedule === "store" && directSatStore) {
                            const type = method.slice(method.indexOf("<") + 1, -1);
                            saturatingStore = `${prefix}.saturatingSigned<${type}, ${subtractSat ? "bool" : "i32"}, i32, bool>(${operands.join(", ")}, p0);`;
                            mapLoads = undefined;
                            return undefined;
                        }
                        if (packedPairwiseSums && /^extadd_pairwise<[iu](8|16)>$/.test(method))
                            helper = method.replace("extadd_pairwise", "pairwiseSum");
                        if (narrow32 === "1" && (method === "narrow<i32>" || method === "narrow<u32>")) {
                            helper = method === "narrow<i32>" && terms.every(shiftedHalfword)
                                ? "gatherNarrow32" : `narrowPacked32<${method === "narrow<u32>" ? "bool" : "i32"}>`;
                        }
                        if (addSat)
                            helper = method.replace("add_sat", "saturatingAddUnsigned");
                        if (subSat)
                            helper = method.replace("sub_sat", "saturatingSubtractUnsigned");
                        if (packedCore && /^abs<i(?:8|16|32)>$/.test(method))
                            helper = method.replace("abs", "absolute");
                        if (signedSat && ["1", "branch", "split", "store"].includes(satSchedule)) {
                            const type = method.slice(method.indexOf("<") + 1, -1);
                            const operationType = method.startsWith("sub") ? "bool" : "i32";
                            helper = satSchedule === "split"
                                ? `saturatingSignedSplit<${type}, ${operationType}>`
                                : `saturatingSigned<${type}, ${operationType}, ${satSchedule === "branch" ? "bool" : "i32"}>`;
                        }
                        if (borrow && (byteExtremum || minMax))
                            helper = `borrowExtrema<${minMax ? minMax[2] : "u8"}, ${method.startsWith("max") ? "bool" : "i32"}, ${borrow}>`;
                        else if (byteExtremum)
                            helper = `byteExtrema<${method.startsWith("max") ? "bool" : "i32"}>`;
                        else if (minMax)
                            helper = `laneExtrema<${minMax[2]}, ${minMax[1] === "max" ? "bool" : "i32"}>`;
                        if (broadcast >= 0) {
                            const value = 2 - broadcast * 2;
                            const inputs = [operands[value], operands[value + 1], operands[broadcast * 2]];
                            products?.set(expr, { index: steps.length, operands: inputs });
                            shiftedProducts?.set(expr, { index: steps.length, operands: [...inputs, "0", "0", "false"] });
                            low = multiply(inputs);
                        }
                        else if (product) {
                            steps[product.index] = "";
                            shiftedProducts?.set(expr, { index: steps.length,
                                operands: [...product.operands, operands[bias * 2], operands[bias * 2], "false"] });
                            low = multiply([...product.operands, operands[bias * 2]]);
                        }
                        else if (residual) {
                            steps[residual.index] = "";
                            const affine = [...residual.operands, ...operands.slice(0, 2), String(method === "sub<i16>")];
                            shiftedProducts?.set(expr, { index: steps.length, operands: affine });
                            low = `${prefix}.affineBroadcast(${affine.join(", ")})`;
                        }
                        else if (satBound >= 0) {
                            const value = satBound === 0 ? 2 : 0;
                            const uniform = constantSignedSat ? "uniformSignedSaturation" : "uniformSaturation";
                            let subtract = subtractSat;
                            let bound = operands[satBound * 2];
                            if (constantSignedSat) {
                                const signed = signedSplatValue(terms[satBound], satType.slice(1));
                                subtract = subtract !== (signed < 0);
                                bound = packedLiteral(Math.abs(signed), Number(satType.slice(1)));
                            }
                            low = `${prefix}.${uniform}<${satType}, ${subtract ? "bool" : "i32"}>(` +
                                `${operands[value]}, ${operands[value + 1]}, ${bound})`;
                        }
                        else if (minMax && uniform >= 0) {
                            const value = uniform === 0 ? 2 : 0;
                            const type = minMax[2];
                            const max = minMax[1] === "max";
                            const packedBound = operands[uniform * 2];
                            const input = [operands[value], operands[value + 1]];
                            const width = type.slice(1);
                            const signed = clampSteps && signedSplatValue(terms[uniform], width);
                            const numeric = signed === undefined || signed >= 0 || type.startsWith("i")
                                ? signed : signed + 2 ** Number(width);
                            const inner = numeric === undefined ? undefined : clampSteps?.get(terms[1 - uniform]);
                            if (inner && numeric !== undefined && inner.type === type && inner.max !== max &&
                                (max ? numeric <= inner.bound : inner.bound <= numeric)) {
                                steps[inner.index] = "";
                                const bounds = (max ? [numeric, inner.bound] : [inner.bound, numeric])
                                    .map(bound => packedLiteral(bound, Number(width)));
                                low = `${prefix}.uniformClamp<${type}>(${[...inner.input, ...bounds].join(", ")})`;
                            }
                            else {
                                if (numeric !== undefined) {
                                    clampSteps?.set(expr, { index: steps.length, type, max, bound: numeric, input });
                                }
                                low = uniformExtrema
                                    ? `${prefix}.uniformExtrema<${type}, ${max ? "bool" : "i32"}>(${input.join(", ")}, ${packedBound})`
                                    : `${prefix}.${helper}(${operands.join(", ")})`;
                            }
                        }
                        else if (comparison && bound >= 0) {
                            const op = comparison[1];
                            const reverse = (op === "lt" || op === "ge") !== (bound === 0);
                            const invert = op === "le" || op === "ge";
                            const ordered = bound === 0 ? [...operands.slice(2), ...operands.slice(0, 2)] : operands;
                            low = `${prefix}.uniformThreshold<${comparison[2]}, ${reverse ? "bool" : "i32"}, ${invert ? "bool" : "i32"}>(${ordered.join(", ")})`;
                        }
                        else
                            low = `${prefix}.${helper}(${operands.join(", ")})`;
                        high = prefix + ".lane.take_hi()";
                    }
                }
                else {
                    if (!op || operations.get(op) !== expr.args.length)
                        return;
                    const values = [];
                    for (const child of expr.args) {
                        const value = match(child, bindings);
                        if (!value)
                            return;
                        values.push(value);
                    }
                    low = combine(op, values.map((v) => v + "lo"));
                    high = combine(op, values.map((v) => v + "hi"));
                }
                const name = "w" + steps.length;
                floats?.publish();
                if (mapLoad !== undefined)
                    mapLoads?.push({ argument: mapLoad, step: steps.length, word: name });
                steps.push(`const ${name}lo = ${low}; const ${name}hi = ${high}; ` +
                    (publishI32 ? `${prefix}.remember_i32x4_high(${name}hi); ` : "") +
                    (equality && op === "load" ? "" : `${prefix}.${shuffleScratch(shuffleLaneScratch)}(${name}hi);`));
                return name;
            };
            if (previous) {
                priorResult = match(previous.value);
                if (!priorResult)
                    return;
            }
            const reductionType = reduce?.startsWith("bitmask") ? "i32" : "bool";
            const rangeInput = helperReduce && maskResult instanceof CallExpression ? maskResult.args[0] : reductionCall.args[0];
            const range = !selectedTest && wordRanges && reduce && rangeInput
                ? wordRange(rangeInput, reduce, operation, laneCall, helperReduce ? maskHelper : undefined, unsignedRanges, generalWordRanges || !!countType) : undefined;
            const laneSet = !selectedTest && laneSets && reduce && rangeInput
                ? wordLaneEquality(rangeInput, reduce, operation, laneCall, helperReduce ? maskHelper : undefined, laneSets === "halfwords")
                : undefined;
            const union = !selectedTest && intervalUnion && wordRanges && !range && !laneSet && reduce?.startsWith("bitmask") && rangeInput
                ? wordRangeOrLane(rangeInput, reduce, operation, laneMethod, intervalLiteral, helperReduce ? maskHelper : undefined)
                : undefined;
            const gatherWidth = !selectedTest && sumThresholds && unshadowedSimd && !helperReduce
                ? /^bitmask<[iu](8|16)>$/.exec(reduce ?? "")?.[1] : undefined;
            const sumCandidate = gatherWidth && rangeInput ? wordSumThreshold(rangeInput, laneMethod, (expr, width) => expr instanceof IdentifierExpression && seen.has(expr.text)
                ? undefined : intervalLiteral(expr, width)) : undefined;
            const sumThreshold = sumCandidate && sumCandidate.width === Number(gatherWidth) ? sumCandidate : undefined;
            if (countType && !range && !laneSet && !union && !sumThreshold)
                return;
            let result;
            let secondWord;
            let sumRight;
            let selectedResult = selectedTest;
            if (selectedTest && rangeInput) {
                const width = /^bitmask<[iu](8|16|32|64)>$/.exec(reduce ?? "")?.[1];
                const predicate = width && counterPredicate(rangeInput, width, laneCall);
                const direct = selectedPredicates && selectedMaskPredicate(selectedTest, rangeInput, laneMethod);
                const captured = rangeInput instanceof IdentifierExpression && packed?.has(rangeInput.text) && predicateReads.get(node);
                if (direct) {
                    result = emitMaskPredicate(direct);
                    selectedResult = direct.test;
                }
                else if (captured) {
                    result = match(rangeInput);
                    selectedResult = captured.test;
                }
                else {
                    result = predicate && width ? emitPredicate(predicate, width) : match(rangeInput);
                }
            }
            else if (equality) {
                result = match(equality[0]);
                secondWord = result && match(equality[1]);
                if (!secondWord)
                    return;
            }
            else if (bitwise) {
                result = match(bitwiseArg);
            }
            else if (wordSum || laneRead) {
                result = match(wordSum ? sumInput?.input ?? node.args[0] : laneRead.input);
            }
            else if (range) {
                if (helperReduce && (maskHelper?.returnType === "bool") !== (reductionType === "bool"))
                    return;
                result = match(helperReduce ? reductionCall.args[0] : range.value);
            }
            else if (laneSet) {
                if (helperReduce && maskHelper?.returnType !== "i32")
                    return;
                result = match(helperReduce ? reductionCall.args[0] : laneSet.value);
            }
            else if (union) {
                if (helperReduce && maskHelper?.returnType !== "i32")
                    return;
                result = match(helperReduce ? reductionCall.args[0] : union.value);
            }
            else if (sumThreshold) {
                result = match(sumThreshold.operands[0]);
                sumRight = result && match(sumThreshold.operands[1]);
                if (!sumRight)
                    return;
            }
            else if (helperReduce && maskHelper && maskResult instanceof CallExpression) {
                if (reductionType === "bool" ? maskHelper.returnType !== "bool" : maskHelper.returnType === "bool")
                    return;
                const words = bindHelper(maskHelper, node);
                if (words)
                    result = match(maskResult.args[0], words);
            }
            else {
                result = match(pairInput ?? (value ? node : node.args[store ? 1 : 0]), undefined, directFloatStore || !!floatLoads);
            }
            if ((!result && !saturatingStore) || (!packed && value && vectorOps < (reuse === undefined ? 2 : 1)) ||
                (previous && !usedPrior))
                return;
            if (usedFloatNarrow && memoryMode === "profile") {
                rewrite(node, previous, reuse, packed, pairInput, scalarFloats, "direct");
                return;
            }
            if (result && floatLoads) {
                const type = floats?.memoryChainType(result, floatLoads);
                const selected = type === "f64" || (type === "f32" && engine === "wago") ? "direct" :
                    type === "f32" && engine === "v8" ? "store" : undefined;
                if (selected) {
                    rewrite(node, previous, reuse, packed, pairInput, scalarFloats, selected);
                    return;
                }
            }
            const floatStore = result && directFloatStore ? floats?.store(result, "p0", storeOffset ?? 0) : undefined;
            if (floats?.hasValues && tuneFloat && !floats.reusedArithmetic && !floatStore) {
                rewrite(node, previous, reuse, packed, pairInput, false);
                return;
            }
            if (result && (directFloatStore || floatLoads) && !floatStore)
                floats?.pack(result);
            if (floatStore)
                mapLoads = undefined;
            floats?.publish();
            let storeInstruction = floatStore ?? saturatingStore ?? `${prefix}.write(p0, ${result}lo, ${result}hi);`;
            if (laneStore) {
                const { type, half, shift, immediate, alignment } = laneStore;
                storeInstruction = `store<${type}>(p0, ${type}(${result}${half} >> ${shift}), ${immediate}, ${alignment});`;
            }
            else if (fullStore && offsetStore && !floatStore) {
                if (storeOffset !== undefined) {
                    storeInstruction = `if (ASC_FEATURE_THREADS) {
            ${prefix}.lane.store(p0, ${result}lo, ${result}hi, ${storeOffset});
          } else {
            store<u64>(p0, ${result}hi, ${storeOffset + 8});
            store<u64>(p0, ${result}lo, ${storeOffset});
          }`;
                }
                else {
                    storeInstruction = `${prefix}.lane.store(p0, ${result}lo, ${result}hi, p${args.length});`;
                    args.push(node.args[2]);
                    argTypes.push("usize");
                }
            }
            let resultExpression = `new ${prefix}.Vector(${result}lo, ${result}hi)`;
            if (value && reuse !== undefined) {
                let slot = slots.get(reuse);
                if (!slot) {
                    slot = prefix + "Result" + slots.size;
                    slots.set(reuse, slot);
                }
                resultExpression = `${prefix}.reuseResult(p${args.length}, ${result}lo, ${result}hi)`;
                args.push(Node.createIdentifierExpression(slot, node.range));
                argTypes.push(prefix + ".Vector | null");
            }
            const window = !wide && windows && fullStore && result && wordWindow(node.args[1], injected);
            const rangeCall = range &&
                `${prefix}.${range.fn}<${range.types}${countType ? ", bool" : ""}>(${result}lo, ${result}hi, ` +
                    `${range.bias}, ${range.outside}, ${range.lastLimit}${range.complement ? ", true" : ""})`;
            const laneSetCall = laneSet &&
                `${prefix}.laneSetMask<${laneSet.types}, ${countType ? "bool" : "i32"}>(${result}lo, ${result}hi, ${laneSet.args.join(", ")})`;
            const unionCall = union &&
                `${prefix}.rangeOrLaneMask<u${union.width}, ${union.powerOfTwo ? "bool" : "i32"}, ${countType ? "bool" : "i32"}>` +
                    `(${result}lo, ${result}hi, ${[union.bias, union.limit, union.member].map(value => packedLiteral(value, union.width)).join(", ")})`;
            const sumCall = sumThreshold && sumRight &&
                `${prefix}.sumThresholdMask<${sumThreshold.type}, ${sumThreshold.subtract ? "bool" : "i32"}, ` +
                    `${sumThreshold.invert ? "bool" : "i32"}, ${countType ? "bool" : "i32"}>(${result}lo, ${result}hi, ` +
                    `${sumRight}lo, ${sumRight}hi, ${packedLiteral(2 ** (2 * sumThreshold.width - 1) - 1 - sumThreshold.sum, 2 * sumThreshold.width)})`;
            const maskCall = rangeCall || laneSetCall || unionCall || sumCall;
            const scalarType = bitwise ? bitwiseHelper?.returnType : wordSum?.returnType ?? laneRead?.type;
            let scalarResult = wordSum
                ? sumInput
                    ? `${scalarType}(${prefix}.${sumInput.bytes ? "sumUnsignedBytes" : "sumUnsignedHalfwords"}(${result}lo, ${result}hi))`
                    : `${scalarType}(u32(${result}lo) + u32(${result}lo >> 32) + u32(${result}hi) + u32(${result}hi >> 32))`
                : undefined;
            if (selectedResult && result)
                scalarResult = wordMaskResult(selectedResult, result, selectedResult !== selectedTest);
            if (secondWord) {
                const differences = `((${result}lo ^ ${secondWord}lo) | (${result}hi ^ ${secondWord}hi))`;
                const bits = fullComparison?.bits ?? helperEquality?.bits ?? -1n;
                let mask = bits === -1n ? undefined : `u64(0x${bits.toString(16)})`;
                if (helperEquality?.selector && equalityName !== undefined) {
                    const selector = helperEquality.selector;
                    let name = equalitySelectors.get(equalityName);
                    if (!name) {
                        name = prefix + "EqualityMask" + equalitySelectors.size;
                        equalitySelectors.set(equalityName, name);
                        definitions.push(`@inline function ${name}(${selector.parameters.join(", ")}): u64 { ${selector.body} }`);
                    }
                    const parameters = selector.types.map((_, i) => "p" + (args.length + i));
                    mask = `${name}(${parameters.join(", ")})`;
                    args.push(...node.args.slice(2));
                    argTypes.push(...selector.types);
                }
                sampledEquality ||= mask !== undefined;
                const inspected = mask ? `(${differences} & ${mask})` : differences;
                const test = `${inspected} == 0`;
                scalarResult = helperEquality ? test : `i32(${test})`;
            }
            if (laneRead) {
                const bit = laneRead.width * laneRead.lane;
                const word = result + (bit < 64 ? "lo" : "hi");
                const bits = `(${word} >> ${bit % 64})`;
                scalarResult = laneRead.type === "f32" ? `reinterpret<f32>(u32(${bits}))` :
                    laneRead.type === "f64" ? `reinterpret<f64>(${bits})` : `${scalarType}(${bits})`;
            }
            const body = [
                ...(wide && result ? [widerWindowStore(wide, prefix, result, storeInstruction, windowMode === "wide-load", borrow)] :
                    window && result ? [windowStore(window, prefix, result, storeInstruction, windowMode === "1", borrow)] : []),
                ...steps,
                store
                    ? storeInstruction
                    : pairInput
                        ? `${prefix}.remember(${result}hi); return ${result}lo;`
                        : value
                            ? `return ${resultExpression};`
                            : bitwise
                                ? bitwise.fold(result + "lo", result + "hi")
                                : scalarResult
                                    ? `return ${scalarResult};`
                                    : maskCall
                                        ? `return ${countType === "u32" ? `u32(${maskCall})` : maskCall};`
                                        : `return ${prefix}.lane.${reduce}(${result}lo, ${result}hi);`,
            ].join("\n");
            const resultType = store ? "void" : pairInput ? "u64" : value ? prefix + ".Vector" :
                scalarType ?? countType ?? (helperReduce ? maskHelper?.returnType : undefined) ?? reductionType;
            const key = (resultType === "u32" ? "u32:" : "") + argTypes.join(",") + body;
            if (defaultScratch && selectedResult && selectedResult !== selectedTest)
                privateScratchHelpers.add(key);
            if ((tuneByteDotScratch && store && namedByteDot) || (tuneRoutingScratch && routedShuffle))
                privateScratchHelpers.add(key);
            if (sumCall && defaultScratch)
                privateScratchHelpers.add(key);
            if (privateRecordScratch && equality?.some(operand => operand instanceof CallExpression &&
                /^splat<[iu](8|16|32|64)>$/.test(laneCall(operand)?.[0] ?? "")))
                privateScratchHelpers.add(key);
            let helper = helpers.get(key);
            if (!helper) {
                helper = prefix + helpers.size;
                helpers.set(key, helper);
                const params = args.map((_, i) => "p" + i + ": " + argTypes[i]);
                const inline = selectedTest || helperEquality || bitwise || inlineHelpers === "masks" && reduce?.startsWith("bitmask") ||
                    inlineByteProducts && body.includes(prefix + ".pairedByteProducts(")
                    ? "@inline "
                    : "";
                definitions.push(`${inline}function ${helper}(${params.join(", ")}): ${resultType} { ${body} }`);
            }
            const mapRoot = mapLoads?.length ? node.args[1] : undefined;
            const mapOperator = mapRoot instanceof CallExpression ? laneMethod(mapRoot) ?? operation(mapRoot) : undefined;
            let maskedBlend;
            if (mapRoot instanceof CallExpression && mapOperator === "bitselect") {
                const [adjusted, , mask] = mapRoot.args;
                if (adjusted instanceof CallExpression && mask instanceof CallExpression) {
                    const adjustment = laneMethod(adjusted), predicate = laneMethod(mask);
                    if (adjustment === "add_sat<u8>" && predicate === "gt<u8>")
                        maskedBlend = "luma";
                    if (adjustment === "min<i16>" && predicate === "gt<i16>")
                        maskedBlend = "pcm";
                }
            }
            node.expression = IdentifierExpression.createIdentifierExpression(helper, node.range);
            node.args = args;
            node.typeArguments = null;
            if (comparison && fullComparison) {
                const literal = Node.createIntegerLiteralExpression(i64_new(1), comparison.range);
                if (fullComparison.constantOnLeft)
                    comparison.left = literal;
                else
                    comparison.right = literal;
            }
            if (mapLoads?.length && !window && result)
                mapStores?.set(node, { types: argTypes, steps, loads: mapLoads, store: storeInstruction,
                    result, signedSaturation: mapSignedSaturation, operator: mapOperator, maskedBlend });
            else if (packedLoads?.length && usedFloatNarrow && !window && result)
                mapStores?.set(node, { types: argTypes, steps, loads: [], packedLoads, store: storeInstruction,
                    result, signedSaturation: false });
            if (store && automaticHelpers && expandedVectorHelper)
                automaticWordStores = true;
            if (store && byteMapHelpers && expandedVectorHelper)
                byteMapWordStores = true;
            if (tunePackedStores && store && vectorOps)
                packedStoreScratch = true;
        };
        if (declarations && statement && fn.body instanceof BlockStatement) {
            const block = fn.body;
            const candidates = new Map();
            for (const name of vectors) {
                const declaration = declarations.get(name);
                const scope = vectorScopes.get(name);
                if (!declaration?.initializer || !scope)
                    continue;
                const base = prefix + "Local" + candidates.size;
                candidates.set(name, { lo: base + "Lo", hi: base + "Hi", declaration, scope });
            }
            const lowered = lowerWordLocals(block, candidates, prefix, statement, (call, packed, input) => rewrite(call, undefined, undefined, packed, input), () => {
                const count = definitions.length;
                const helperCount = helpers.size;
                return () => {
                    definitions.length = count;
                    for (const [key, helper] of helpers)
                        if (Number(helper.slice(prefix.length)) >= helperCount)
                            helpers.delete(key);
                };
            }, splitConditionalLocals, scalarReads && predicateCounters && process.env["AS_SIMD_WORD_COUNTER_SUMS"] !== "0"
                ? packed => foldWordHorizontalSums(block, packed, prefix, injected, laneMethod) : undefined);
            for (const name of lowered)
                vectors.delete(name);
        }
        if (consecutive)
            walk(fn.body, (node) => {
                if (!(node instanceof BlockStatement))
                    return;
                const assignment = (stmt) => {
                    if (!(stmt instanceof ExpressionStatement))
                        return undefined;
                    const expr = stmt.expression;
                    if (!(expr instanceof BinaryExpression) || expr.operator !== 101 ||
                        !(expr.left instanceof IdentifierExpression))
                        return undefined;
                    const local = expr.left.text;
                    if (!vectors.has(local) || fn.signature.parameters.some(p => p.name.text === local))
                        return undefined;
                    return { local, value: expr.right, expr };
                };
                for (let i = 1; i < node.statements.length; i++) {
                    const previous = assignment(node.statements[i - 1]);
                    const next = assignment(node.statements[i]);
                    if (!previous || next?.local !== previous.local || !(next.value instanceof CallExpression))
                        continue;
                    const callee = next.value.expression;
                    const reuse = reuseSlots && inLoop.has(next.expr) && privateValues.has(next.local);
                    rewrite(next.value, previous, reuse ? next.local : undefined);
                    if (callee !== next.value.expression) {
                        if (reuse)
                            next.expr.right = useSlot(next.local, next.value);
                        node.statements.splice(--i, 1);
                    }
                }
            });
        const rewriteWithSlot = (call, local) => {
            const callee = call.expression;
            rewrite(call, undefined, local);
            const last = call.args.at(-1);
            return callee !== call.expression && last instanceof IdentifierExpression &&
                last.text === slots.get(local) ? useSlot(local, call) : call;
        };
        walk(fn.body, (node, parent) => {
            if (reuseSlots && inLoop.has(node)) {
                if (node instanceof BinaryExpression && node.operator === 101 &&
                    node.left instanceof IdentifierExpression && privateValues.has(node.left.text) &&
                    node.right instanceof CallExpression && parent instanceof ExpressionStatement) {
                    node.right = rewriteWithSlot(node.right, node.left.text);
                    return;
                }
                if (node instanceof VariableDeclaration && privateValues.has(node.name.text) &&
                    node.initializer instanceof CallExpression) {
                    node.initializer = rewriteWithSlot(node.initializer, node.name.text);
                    return;
                }
            }
            rewrite(node);
        });
        if (mapStores && statement) {
            const fused = fuseWordMaps(fn, mapStores, prefix, mapDefinitions, statement, mapCounts, fuseStores);
            fusedWordMapCount ||= fused;
        }
        if (statement && fn.body instanceof BlockStatement)
            for (const slot of slots.values())
                fn.body.statements.unshift(statement(`let ${slot}: v128 | null = null;`));
        for (const { loop, setup, parent, replace } of streamLoops) {
            const statements = (parent ?? fn.body).statements;
            const index = statements.indexOf(loop);
            if (index >= 0)
                statements.splice(index, replace ? 1 : 0, setup);
        }
    }
    const privatePopcountScratch = defaultPairwisePopcount && pairwisePopcount &&
        defaultScratch &&
        definitions.some(def => def.includes(`${prefix}.pairwisePopcount`));
    const isBytePopcountHelper = (definition) => definition.includes(`${prefix}.lane.popcnt<i8>(`);
    const privateBytePopcount = speedBuild && !observableScratch &&
        defaultScratch && definitions.some(isBytePopcountHelper);
    const privateStereoScratch = (fusedStereoStores || fusedHalfwordStereoStores) &&
        defaultScratch;
    const privateStateScratch = packedStateDefaults && defaultScratch &&
        definitions.some(def => def.includes(`${prefix}.lane.replace_lane<i64>`) ||
            def.includes(`${prefix}.lane.replace_lane<u64>`));
    const privateAverageScratch = tunedWordNarrowing && foldedWordAverages &&
        defaultScratch;
    const privateWordScratch = byteMapWordStores && !observableScratch && defaultScratch ||
        privatePopcountScratch || privateStereoScratch || privateAverageScratch ||
        privateStateScratch || (countWordMaps === "private" && fusedWordMapCount) ||
        [...privateScratchHelpers].some(key => helpers.has(key));
    packedStoreScratch &&= !automaticWordStores && !mapDefinitions.length;
    const defaultInlining = process.env["AS_SIMD_INLINE_WORDS"] === undefined;
    const inlineAll = inlineHelpers === "all" ||
        ((privateWordScratch || packedStoreScratch) && defaultInlining);
    const inlineBytePopcount = privateBytePopcount && defaultInlining;
    return {
        helpers: [...(inlineAll || inlineBytePopcount
                ? definitions.map(definition => (inlineAll || isBytePopcountHelper(definition)) && !definition.startsWith("@inline ")
                    ? "@inline " + definition : definition)
                : definitions),
            ...mapDefinitions, ...(fusedStereoStores ? [
                `@inline function ${stereoHelper}(d: usize, e: usize, a: usize, b: usize, oddFirst: bool, ` +
                    `laneFirst: bool, laneSecond: bool): void { ${prefix}.splitStereoWords(d, e, a, b, oddFirst, laneFirst, laneSecond); }`,
            ] : []), ...(fusedHalfwordStereoStores ? [
                `@inline function ${stereoHelper}16(d: usize, e: usize, a: usize, b: usize, oddFirst: bool, ` +
                    `laneFirst: bool, laneSecond: bool, shiftedA: bool, shiftedB: bool): void { ` +
                    `${prefix}.splitStereoHalfwords(d, e, a, b, oddFirst, laneFirst, laneSecond, shiftedA, shiftedB); }`,
            ] : [])],
        automaticWordStores,
        fusedWordMaps: mapDefinitions.length > 0,
        privateWordScratch: privateWordScratch || privateBytePopcount,
        packedStoreScratch,
        sampledEquality,
    };
}
