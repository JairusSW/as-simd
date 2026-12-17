import { BinaryExpression, BlockStatement, CallExpression, CommonFlags, ExpressionStatement, IdentifierExpression, IntegerLiteralExpression, Node, ReturnStatement, Token, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";
import { narrowRightShift } from "./narrow-shift.js";
import { mixedComparisonMask, narrowComparisonConstant, planPackedFloatThreshold, planPackedThreshold, reverseLaneRelation } from "./compare-width.js";
import { wordBiasLiteral } from "./word-saturated-threshold.js";
import { signedDotLiteral } from "./word-halfword-dot.js";
import { floatLiteralValue } from "./word-float-stream.js";
import { crossSignSaturation } from "./packed-saturation.js";
function pureAddress(expr) {
    return expr instanceof IdentifierExpression || expr instanceof IntegerLiteralExpression ||
        (expr instanceof BinaryExpression && [Token.Plus, Token.Minus, Token.Asterisk,
            Token.LessThan_LessThan].includes(expr.operator) && pureAddress(expr.left) && pureAddress(expr.right));
}
export function wordRepairedCompare(root, op, lane, shift) {
    if ((op !== "or" && op !== "andnot") || root.args.length !== 2)
        return;
    const [comparison, sign] = root.args;
    if (!(comparison instanceof CallExpression) || !(sign instanceof CallExpression) ||
        comparison.args.length !== 2 || sign.args.length !== 2)
        return;
    const ordered = /^(lt|le|gt|ge)<([iu])(8|16)>$/.exec(lane(comparison) ?? "");
    const [left, right] = comparison.args;
    const [checked, amount] = sign.args;
    if (!ordered || !(left instanceof IdentifierExpression) || !(right instanceof IdentifierExpression) ||
        !(checked instanceof IdentifierExpression) || (checked.text !== left.text && checked.text !== right.text))
        return;
    const [, relation, signedness, width] = ordered;
    const bits = Number(width);
    const signBound = lane(sign) === `lt<i${width}>` && wordBiasLiteral(amount, bits, lane) === 0;
    const signShift = shift(sign) === `shr<i${width}>` && amount instanceof IntegerLiteralExpression &&
        i64_to_f64(amount.value) === bits - 1;
    if (!signBound && !signShift)
        return;
    const swap = relation === "gt" || relation === "le";
    const invert = relation === "ge" || relation === "le";
    const checkLeft = (checked.text === left.text) !== swap;
    return { left, right, type: signedness + width, swap, flags: [checkLeft, (op === "or") !== invert, invert] };
}
export function packedQuarter(expr, operation, lane) {
    function unmask(input) {
        if (input instanceof CallExpression) {
            if (operation(input) === "not" && input.args.length === 1)
                return { value: input.args[0], mask: -1 };
            if (operation(input) === "xor" && input.args.length === 2) {
                const [value, splat] = input.args;
                if (splat instanceof CallExpression && splat.args.length === 1 && /^splat<i(8|16)>$/.test(lane(splat) ?? "") &&
                    splat.args[0] instanceof IntegerLiteralExpression)
                    return { value, mask: i64_to_f64(splat.args[0].value), splat: lane(splat) };
            }
        }
        return { value: input, mask: 0 };
    }
    const outer = unmask(expr);
    if (!(outer.value instanceof CallExpression) || outer.value.args.length !== 2)
        return;
    const avgr = lane(outer.value);
    const bits = avgr === "avgr<u8>" ? 8 : avgr === "avgr<u16>" ? 16 : 0;
    if (!bits)
        return;
    const a = unmask(outer.value.args[0]), mean = unmask(outer.value.args[1]);
    if (!(a.value instanceof IdentifierExpression) || !(mean.value instanceof CallExpression) ||
        mean.value.args.length !== 2 || lane(mean.value) !== avgr)
        return;
    const x = unmask(mean.value.args[0]), y = unmask(mean.value.args[1]);
    if (!(x.value instanceof IdentifierExpression) || !(y.value instanceof IdentifierExpression))
        return;
    const full = (1 << bits) - 1, top = 1 << (bits - 1);
    const masks = [outer, a, mean, x, y];
    if (masks.some(operand => operand.splat && operand.splat !== `splat<i${bits}>`))
        return;
    const [outMask, aMask, midMask, xMask, yMask] = masks.map(operand => operand.mask & full);
    if (aMask !== outMask || xMask !== yMask || midMask !== (xMask ^ outMask))
        return;
    const floor = (mask) => (mask & (top >> 1)) !== 0;
    const sign = (mask) => mask ^ (floor(mask) ? full : 0);
    const mode = sign(outMask);
    if ((mode !== 0 && mode !== top) || mode !== sign(xMask))
        return;
    const b = a.value.text === x.value.text ? y.value : a.value.text === y.value.text ? x.value : undefined;
    if (b)
        return { a: a.value, b, type: `${mode ? "i" : "u"}${bits}`,
            bias: (floor(xMask) ? 0 : 1) + (floor(outMask) ? 0 : 2) };
    return undefined;
}
function intrinsic(range, ns, method, args, type) {
    return Node.createCallExpression(Node.createPropertyAccessExpression(Node.createIdentifierExpression(ns, range), Node.createIdentifierExpression(method, range), range), type ? [Node.createNamedType(Node.createSimpleTypeName(type, range), null, false, range)] : null, args, range);
}
export function foldWordNarrowing(fn, injected, operation, lane, shift, options) {
    let average = false, gain = false, wrapped = false, saturation = false, weighted = false, masks = false;
    const references = new Map();
    walk(fn.body, expr => {
        if (expr instanceof IdentifierExpression)
            references.set(expr.text, (references.get(expr.text) ?? 0) + 1);
    });
    walk(fn.body, block => {
        if (!(block instanceof BlockStatement))
            return;
        const aliases = new Map();
        for (let index = 0; index < block.statements.length; ++index) {
            const statement = block.statements[index];
            if (statement instanceof VariableStatement && statement.declarations.length === 1) {
                const declaration = statement.declarations[0];
                if (declaration.flags & CommonFlags.Const && declaration.initializer) {
                    aliases.set(declaration.name.text, { value: declaration.initializer, statement });
                    continue;
                }
            }
            const expr = statement instanceof ExpressionStatement ? statement.expression : undefined;
            const store = expr instanceof CallExpression && operation(expr) === "store" && expr.args.length === 2 &&
                pureAddress(expr.args[0]) ? expr : undefined;
            const value = store ? store.args[1] : statement instanceof ReturnStatement ? statement.value : null;
            const folded = value && matchNarrowing(value, aliases, references, operation, lane, shift, options, injected);
            aliases.clear();
            if (!folded)
                continue;
            const { used } = folded;
            if (!block.statements.slice(index - used.size, index).every(stmt => used.has(stmt)))
                continue;
            if ("replacement" in folded) {
                const replacement = folded.replacement;
                if (!replacement || !injected.includes("v128"))
                    continue;
                if (store)
                    store.args[1] = replacement;
                else
                    statement.value = replacement;
                block.statements.splice(index - used.size, used.size);
                index -= used.size;
                saturation ||= options.saturation === true;
                wrapped ||= options.wrapping === true;
                weighted ||= options.weighted === true;
                masks ||= options.masks === true;
                continue;
            }
            const { bytes, signed, rounding, inputs } = folded;
            const gainFactor = folded.gain;
            const ns = bytes ? "i8x16" : "i16x8";
            if (rounding === undefined ? !injected.includes("v128") :
                !injected.includes(ns) || ((signed || !rounding) && !injected.includes("v128")))
                continue;
            const range = value.range;
            const id = (name) => Node.createIdentifierExpression(name, range);
            const call = (ns, method, args, lane) => intrinsic(range, ns, method, args, lane);
            const low = bytes ? 0x80 : 0x8000;
            const bias = (signed ? low : 0) ^ (rounding ? 0 : low * 2 - 1);
            const adjust = (value) => bias
                ? call("v128", "xor", [value, call(ns, "splat", [
                        bias >= low
                            ? Node.createUnaryPrefixExpression(Token.Minus, Node.createIntegerLiteralExpression(i64_new(low * 2 - bias), range), range)
                            : Node.createIntegerLiteralExpression(i64_new(bias), range),
                    ])])
                : value;
            const width = bytes ? 8 : 16;
            const type = (signed ? "i" : "u") + width;
            const add = (a, b) => call("v128", "add_sat", [a, b], type);
            const input = () => id(inputs[0].text);
            const double = () => add(input(), input());
            const result = gainFactor === 4 ? add(double(), double())
                : gainFactor === 3 ? add(double(), input())
                    : gainFactor === 2 ? double()
                        : rounding === undefined
                            ? call("v128", "sub", [
                                call("v128", "max", inputs, type),
                                call("v128", "min", inputs.map(input => id(input.text)), type),
                            ], "i" + width)
                            : adjust(call(ns, "avgr_u", inputs.map(adjust)));
            if (store)
                store.args[1] = result;
            else
                statement.value = result;
            block.statements.splice(index - used.size, used.size);
            index -= used.size;
            average ||= rounding !== undefined;
            gain ||= gainFactor !== undefined;
        }
    });
    return { average, gain, wrapping: wrapped, saturation, weighted, masks };
}
function matchNarrowing(expr, aliases, references, operation, lane, shift, { averages, differences, gains, wrapping, saturation, weighted, masks, mixedMasks = false, packedLimits = false, packedFloatLimits = false, packedFloatPairs = false }, injected) {
    const reads = new Map();
    const used = new Set();
    function call(value, record = true) {
        for (let depth = 0; depth < 6 && value instanceof IdentifierExpression; depth++) {
            const alias = aliases.get(value.text);
            if (!alias || alias.statement.range.end > value.range.start)
                return;
            if (record) {
                const uses = reads.get(value.text) ?? new Set();
                uses.add(value);
                reads.set(value.text, uses);
                used.add(alias.statement);
            }
            value = alias.value;
        }
        return value instanceof CallExpression ? value : undefined;
    }
    const root = call(expr);
    const narrow = root && /^narrow<([iu])(16|32)>$/.exec(lane(root) ?? "");
    if (!root || !narrow || root.args.length !== 2)
        return;
    const [, signedness, wide] = narrow;
    const bytes = wide === "16", signed = signedness === "i", width = bytes ? 8 : 16;
    const one = (expr) => expr instanceof IntegerLiteralExpression && i64_to_f64(expr.value) === 1;
    const pair = (expr, method) => {
        const op = call(expr);
        return op && op.args.length === 2 && lane(op) === method ? op.args : undefined;
    };
    const privateAliases = () => [...reads].every(([name, uses]) => references.get(name) === uses.size + 1);
    if (masks) {
        if (!signed)
            return;
        const inputs = new Set();
        const replacement = mergeWordComparisonMasks(root, width, call, operation, lane, inputs, mixedMasks, injected, packedLimits, packedFloatLimits, packedFloatPairs);
        if (replacement && privateAliases() && [...inputs].every(name => !reads.has(name)))
            return { replacement, used };
        return;
    }
    if (wrapping) {
        const inputs = new Set();
        const replacement = mergeWrappingHalves(root, width, call, operation, lane, shift, inputs, signed);
        if (replacement && privateAliases() && [...inputs].every(name => !reads.has(name)))
            return { replacement, used };
        return;
    }
    if (gains) {
        function halfGain(value, part) {
            const op = call(value);
            if (!op || op.args.length !== 2)
                return;
            const extended = (value) => {
                const extend = call(value);
                if (extend?.args.length === 1 && lane(extend) === `extend_${part}<${signedness}${width}>`)
                    return extend.args[0];
                return undefined;
            };
            const [a, b] = op.args;
            if (shift(op) === `shl<i${wide}>` || shift(op) === `shl<u${wide}>`) {
                if (!(b instanceof IntegerLiteralExpression))
                    return;
                const literal = i64_to_f64(b.value);
                if (literal < 0 || literal > 0x7fffffff)
                    return;
                const amount = literal & (Number(wide) - 1);
                const input = extended(a);
                if ((amount === 1 || amount === 2) && input instanceof IdentifierExpression)
                    return { input, gain: 1 << amount };
                return;
            }
            const extmul = lane(op) === `extmul_${part}<${signedness}${width}>`;
            if (!extmul && lane(op) !== `mul<i${wide}>`)
                return;
            const splatBits = extmul ? width : Number(wide);
            function factor(value) {
                const splat = call(value, false);
                if (splat?.args.length !== 1 || !(splat.args[0] instanceof IntegerLiteralExpression) ||
                    ![`splat<i${splatBits}>`, `splat<u${splatBits}>`].includes(lane(splat) ?? ""))
                    return;
                const gain = i64_to_f64(splat.args[0].value);
                if (gain !== 2 && gain !== 3 && gain !== 4)
                    return;
                call(value);
                return gain;
            }
            const right = factor(b);
            const gain = right ?? factor(a);
            const source = right === undefined ? b : a;
            const input = extmul ? source : extended(source);
            return gain !== undefined && input instanceof IdentifierExpression ? { input, gain } : undefined;
        }
        const low = halfGain(root.args[0], "low"), high = low && halfGain(root.args[1], "high");
        if (low && high && low.gain === high.gain && low.input.text === high.input.text &&
            !reads.has(low.input.text) && privateAliases())
            return { bytes, signed, rounding: undefined, inputs: [low.input], gain: low.gain, used };
        return;
    }
    function operands(terms, part, allowMixed = false) {
        const left = call(terms[0]), right = call(terms[1]);
        if (!left || !right || left.args.length !== 1 || right.args.length !== 1)
            return;
        const [a] = left.args, [b] = right.args;
        const signed = lane(left) === `extend_${part}<i${width}>`;
        const signedB = lane(right) === `extend_${part}<i${width}>`;
        if ((!allowMixed && signed !== signedB) || lane(left) !== `extend_${part}<${signed ? "i" : "u"}${width}>` ||
            lane(right) !== `extend_${part}<${signedB ? "i" : "u"}${width}>` ||
            !(a instanceof IdentifierExpression) || !(b instanceof IdentifierExpression))
            return;
        return { a, b, signed, signedB };
    }
    if (weighted) {
        const ns = bytes ? "i8x16" : "i16x8";
        if (!injected.includes(ns))
            return;
        const two = (value) => value instanceof IntegerLiteralExpression && i64_to_f64(value.value) === 2;
        const add = `add<i${wide}>`;
        function splat(value) {
            const op = call(value, false);
            const n = op?.args[0];
            if (!op || op.args.length !== 1 || lane(op) !== `splat<i${wide}>` ||
                !(n instanceof IntegerLiteralExpression))
                return;
            return i64_to_f64(n.value);
        }
        function half(value, part) {
            const shr = call(value);
            if (!shr || shift(shr) !== `shr<${signedness}${wide}>` || shr.args.length !== 2 || !two(shr.args[1]))
                return;
            const rounded = pair(shr.args[0], add);
            if (!rounded)
                return;
            const rightBias = splat(rounded[1]), leftBias = splat(rounded[0]);
            const bias = rightBias ?? leftBias ?? 0;
            if (bias < 0 || bias > 3)
                return;
            if (rightBias !== undefined)
                call(rounded[1]);
            else if (leftBias !== undefined)
                call(rounded[0]);
            const terms = rightBias !== undefined ? pair(rounded[0], add) :
                leftBias !== undefined ? pair(rounded[1], add) : rounded;
            if (!terms)
                return;
            for (const [product, other] of [terms, [terms[1], terms[0]]]) {
                const factor = pair(product, `mul<i${wide}>`);
                if (!factor)
                    continue;
                const constant = splat(factor[1]) === 3 ? 1 : splat(factor[0]) === 3 ? 0 : -1;
                if (constant < 0)
                    continue;
                call(factor[constant]);
                const inputs = operands([factor[1 - constant], other], part);
                if (inputs && inputs.signed === signed)
                    return { ...inputs, bias };
            }
            return undefined;
        }
        const low = half(root.args[0], "low"), high = low && half(root.args[1], "high");
        if (!low || !high || low.bias !== high.bias || low.a.text !== high.a.text || low.b.text !== high.b.text ||
            !privateAliases() || reads.has(low.a.text) || reads.has(low.b.text))
            return;
        const full = (1 << width) - 1, sign = signed ? 1 << (width - 1) : 0;
        const inner = sign ^ (low.bias & 1 ? 0 : full), outer = sign ^ (low.bias & 2 ? 0 : full);
        const mask = (value, bits) => {
            if (!bits)
                return value;
            if (bits === full)
                return intrinsic(root.range, "v128", "not", [value]);
            const constant = Node.createIntegerLiteralExpression(i64_new(bits), root.range);
            return intrinsic(root.range, "v128", "xor", [value, intrinsic(root.range, ns, "splat", [constant])]);
        };
        const average = (a, b) => intrinsic(root.range, ns, "avgr_u", [a, b]);
        const a = Node.createIdentifierExpression(low.a.text, low.a.range);
        const mean = average(mask(a, inner), mask(low.b, inner));
        return { replacement: mask(average(mask(low.a, outer), mask(mean, inner ^ outer)), outer), used };
    }
    if (saturation) {
        const left = call(root.args[0]), right = call(root.args[1]);
        if (left?.args.length !== 2 || right?.args.length !== 2)
            return;
        const method = lane(left);
        const add = method === `add<i${wide}>`;
        if ((!add && method !== `sub<i${wide}>`) || lane(right) !== method)
            return;
        const crossSign = process.env["AS_SIMD_CROSS_SIGN_SATURATION"] === "1";
        const low = operands(left.args, "low", crossSign), high = operands(right.args, "high", crossSign);
        if (!low || !high)
            return;
        const sameOrder = low.a.text === high.a.text && low.b.text === high.b.text &&
            low.signed === high.signed && low.signedB === high.signedB;
        const reversed = low.a.text === high.b.text && low.b.text === high.a.text &&
            low.signed === high.signedB && low.signedB === high.signed;
        if ((!sameOrder && !(add && reversed)) || !privateAliases() ||
            reads.has(low.a.text) || reads.has(low.b.text))
            return;
        if (low.signed === signed && low.signedB === signed)
            return {
                replacement: intrinsic(root.range, "v128", add ? "add_sat" : "sub_sat", [low.a, low.b], signedness + width),
                used,
            };
        if (!crossSign)
            return;
        const ns = bytes ? "i8x16" : "i16x8";
        if (!injected.includes(ns))
            return;
        const laneBinary = (method) => (a, b) => intrinsic(root.range, ns, method, [a, b]);
        const replacement = crossSignSaturation({
            splat: value => {
                const signedValue = value << (32 - width) >> (32 - width);
                const magnitude = Node.createIntegerLiteralExpression(i64_new(Math.abs(signedValue)), root.range);
                const scalar = signedValue < 0 ? Node.createUnaryPrefixExpression(Token.Minus, magnitude, root.range) : magnitude;
                return intrinsic(root.range, ns, "splat", [scalar]);
            },
            xor: (a, b) => intrinsic(root.range, "v128", "xor", [a, b]),
            addUnsigned: laneBinary("add_sat_u"), subUnsigned: laneBinary("sub_sat_u"), subSigned: laneBinary("sub_sat_s"),
            minUnsigned: laneBinary("min_u"), maxSigned: laneBinary("max_s"),
        }, width, add, signed, low.a, low.signed, low.b, low.signedB);
        if (!replacement)
            return;
        return { replacement, used };
    }
    function half(expr, part) {
        const outer = call(expr);
        if (!outer)
            return;
        if (differences && signedness === "u" && lane(outer) === `abs<i${wide}>` && outer.args.length === 1) {
            const terms = pair(outer.args[0], `sub<i${wide}>`);
            const inputs = terms && operands(terms, part);
            if (inputs)
                return { ...inputs, rounding: undefined };
            return;
        }
        if (!averages || shift(outer) !== `shr<${signedness}${wide}>` || !one(outer.args[1]))
            return;
        const sum = pair(outer.args[0], `add<i${wide}>`);
        if (!sum)
            return;
        const bias = call(sum[1]);
        const rounding = bias?.args.length === 1 && lane(bias) === `splat<i${wide}>` && one(bias.args[0]);
        const terms = rounding ? pair(sum[0], `add<i${wide}>`) : sum;
        const inputs = terms && operands(terms, part);
        return inputs && inputs.signed === signed ? { ...inputs, rounding: !!rounding } : undefined;
    }
    const low = half(root.args[0], "low"), high = half(root.args[1], "high");
    if (!low || !high || low.rounding !== high.rounding || low.signed !== high.signed ||
        !((low.a.text === high.a.text && low.b.text === high.b.text) ||
            (low.a.text === high.b.text && low.b.text === high.a.text)))
        return;
    if (!privateAliases())
        return;
    return { bytes, signed: low.signed, rounding: low.rounding, inputs: [low.a, low.b], used, gain: undefined };
}
function mergeWordComparisonMasks(root, bits, resolve, operation, lane, inputs, mixedMasks, injected, packedLimits, packedFloatLimits, packedFloatPairs) {
    const range = root.range, wide = bits * 2, span = 2 ** bits;
    const comparator = (expr) => /^(eq|ne|lt|le|gt|ge)<([iu])(16|32)>$/.exec(lane(expr) ?? "");
    const extension = (expr, part) => {
        const call = resolve(expr);
        const match = call && /^extend_(low|high)<([iu])(8|16)>$/.exec(lane(call) ?? "");
        const input = call?.args[0];
        return match && match[1] === part && Number(match[3]) === bits && input instanceof IdentifierExpression ?
            { input, signed: match[2] === "i" } : undefined;
    };
    const sameInput = (a, b) => a.signed === b.signed && a.input.text === b.input.text;
    const pair = (a, b) => {
        if (!sameInput(a, b))
            return;
        inputs.add(a.input.text);
        return Node.createIdentifierExpression(a.input.text, range);
    };
    const threshold = (call) => {
        const value = call && wordBiasLiteral(call, wide, lane);
        return value === undefined ? undefined : (value & (span * span - 1)) >>> 0;
    };
    const literal = (value, width) => {
        const signed = value >= 2 ** (width - 1) ? value - 2 ** width : value;
        const node = Node.createIntegerLiteralExpression(i64_new(Math.abs(signed)), range);
        return signed < 0 ? Node.createUnaryPrefixExpression(Token.Minus, node, range) : node;
    };
    const vector = (values) => {
        if (values.every(value => value === values[0]))
            return intrinsic(range, "v128", "splat", [literal(values[0], bits)], "i" + bits);
        const bytes = bits === 8 ? values : values.flatMap(value => [value & 255, value >>> 8]);
        return Node.createCallExpression(Node.createIdentifierExpression("v128", range), null, bytes.map(byte => literal(byte, 8)), range);
    };
    const limits = (call, splat) => {
        const lanes = 128 / wide;
        if (splat !== undefined)
            return Array(lanes).fill(splat);
        const type = `i${wide}x${lanes}`;
        if (!call || !(call.expression instanceof IdentifierExpression) || call.expression.text !== type ||
            !injected.includes(type) || call.typeArguments?.length || call.args.length !== lanes)
            return;
        const result = [];
        const magnitude = 2 ** (wide - 1);
        for (const arg of call.args) {
            const value = signedDotLiteral(arg);
            if (value === undefined || value < -magnitude || value >= magnitude)
                return;
            result.push(value < 0 ? value + magnitude * 2 : value);
        }
        return result;
    };
    function applyMasks(mask, packed) {
        if (packed.always.some(Boolean))
            mask = intrinsic(range, "v128", "or", [mask, vector(packed.always)]);
        if (packed.never.some(Boolean))
            mask = intrinsic(range, "v128", "andnot", [mask, vector(packed.never)]);
        return mask;
    }
    const floatRelation = (comparison) => /^(eq|ne|lt|le|gt|ge)<f32>$/.exec(lane(comparison) ?? "")?.[1];
    function floatInput(expr, part) {
        const cast = resolve(expr);
        const kind = cast?.args.length === 1 && lane(cast);
        if (!cast || (kind !== "convert<i32>" && kind !== "convert<u32>"))
            return;
        const input = extension(cast.args[0], part);
        return input && (!input.signed || kind === "convert<i32>") ? input : undefined;
    }
    function readFloatHalf(comparison, part, relation) {
        for (const swap of [false, true]) {
            const input = floatInput(comparison.args[swap ? 1 : 0], part);
            if (!input)
                continue;
            const bound = resolve(comparison.args[swap ? 0 : 1]);
            if (!bound)
                return;
            const splat = bound.args.length === 1 && lane(bound) === "splat<f32>";
            const constructor = injected.includes("f32x4") && bound.expression instanceof IdentifierExpression &&
                bound.expression.text === "f32x4" && !bound.typeArguments?.length && bound.args.length === 4;
            if (!splat && !constructor)
                return;
            const values = [];
            for (const arg of bound.args) {
                const value = floatLiteralValue(arg);
                if (value === undefined)
                    return;
                values.push(value);
            }
            return { input, relation: swap ? reverseLaneRelation[relation] : relation,
                values: splat ? Array(4).fill(values[0]) : values };
        }
        return undefined;
    }
    function compareInputs(relation, a, b, c, d, signedOrder) {
        const left = pair(a, c), right = pair(b, d);
        if (!left || !right)
            return;
        const mixed = a.signed !== b.signed;
        const kind = relation === "eq" || relation === "ne" || signedOrder && (mixed || a.signed) ? "i" : "u";
        const mask = intrinsic(range, "v128", relation, [left, right], kind + bits);
        if (!mixed)
            return mask;
        const { checkLeft, truthWhenHigh } = mixedComparisonMask(relation, a.signed, signedOrder);
        const zero = intrinsic(range, "v128", "splat", [literal(0, bits)], "i" + bits);
        const checked = Node.createIdentifierExpression((checkLeft ? a : b).input.text, range);
        const negative = intrinsic(range, "v128", "lt", [checked, zero], "i" + bits);
        return intrinsic(range, "v128", truthWhenHigh ? "or" : "andnot", [mask, negative]);
    }
    let budget = 24;
    function merge(low, high) {
        if (--budget < 0)
            return;
        const a = resolve(low), c = resolve(high);
        if (!a || !c || a.args.length !== 2 || c.args.length !== 2)
            return;
        const ao = comparator(a), co = comparator(c);
        if (!ao || !co) {
            const lowRelation = bits === 16 && (packedFloatLimits || packedFloatPairs) ? floatRelation(a) : undefined;
            const highRelation = lowRelation && floatRelation(c);
            if (lowRelation && highRelation) {
                if (packedFloatPairs) {
                    const lowLeft = floatInput(a.args[0], "low"), lowRight = floatInput(a.args[1], "low");
                    const highLeft = floatInput(c.args[0], "high"), highRight = floatInput(c.args[1], "high");
                    if (lowLeft && lowRight && highLeft && highRight) {
                        if (lowRelation === highRelation && sameInput(lowLeft, highLeft) && sameInput(lowRight, highRight))
                            return compareInputs(lowRelation, lowLeft, lowRight, highLeft, highRight, true);
                        if (lowRelation === reverseLaneRelation[highRelation] && sameInput(lowLeft, highRight) && sameInput(lowRight, highLeft))
                            return compareInputs(lowRelation, lowLeft, lowRight, highRight, highLeft, true);
                        return;
                    }
                }
                if (!packedFloatLimits)
                    return;
                const first = readFloatHalf(a, "low", lowRelation), second = first && readFloatHalf(c, "high", highRelation);
                if (first && second && first.relation === second.relation) {
                    const input = pair(first.input, second.input);
                    if (input) {
                        const packed = planPackedFloatThreshold([...first.values, ...second.values], first.input.signed, first.relation);
                        const type = first.input.signed ? "i16" : "u16";
                        return applyMasks(intrinsic(range, "v128", first.relation, [input, vector(packed.threshold)], type), packed);
                    }
                }
            }
            const op = operation(a);
            if ((op !== "and" && op !== "or" && op !== "xor") || op !== operation(c))
                return;
            const left = merge(a.args[0], c.args[0]), right = left && merge(a.args[1], c.args[1]);
            if (left && right)
                return intrinsic(range, "v128", op, [left, right]);
            return;
        }
        if (Number(ao[3]) !== wide || Number(co[3]) !== wide || ao[2] !== co[2])
            return;
        const leftA = extension(a.args[0], "low"), leftC = extension(c.args[0], "high");
        const rightA = extension(a.args[1], "low"), rightC = extension(c.args[1], "high");
        if (leftA && leftC && rightA && rightC) {
            const relation = ao[1];
            const mixed = leftA.signed !== rightA.signed;
            const equality = relation === "eq" || relation === "ne";
            if (relation !== co[1] || mixed && (!mixedMasks || mixedMasks === "ordered" && equality))
                return;
            return compareInputs(relation, leftA, rightA, leftC, rightC, ao[2] === "i");
        }
        const first = leftA ?? rightA, second = leftC ?? rightC;
        if (!first || !second)
            return;
        const relation = leftA ? ao[1] : reverseLaneRelation[ao[1]];
        if (relation !== (leftC ? co[1] : reverseLaneRelation[co[1]]))
            return;
        const lowCall = resolve(a.args[leftA ? 1 : 0]), highCall = resolve(c.args[leftC ? 1 : 0]);
        const bound = threshold(lowCall), other = threshold(highCall);
        const raw = bound === undefined || bound !== other ? undefined : narrowComparisonConstant(bits, first.signed, bound);
        let right;
        let packed;
        if (raw !== undefined) {
            right = intrinsic(range, "v128", "splat", [literal(raw, bits)], "i" + bits);
        }
        else {
            if (!packedLimits)
                return;
            const lowLimits = limits(lowCall, bound), highLimits = limits(highCall, other);
            if (!lowLimits || !highLimits)
                return;
            packed = planPackedThreshold(bits, [...lowLimits, ...highLimits], first.signed, ao[2] === "i", relation);
            right = vector(packed.threshold);
        }
        const left = pair(first, second);
        if (!left)
            return;
        const kind = relation === "eq" || relation === "ne" || ao[2] === "i" && first.signed ? "i" : "u";
        const mask = intrinsic(range, "v128", relation, [left, right], kind + bits);
        return packed ? applyMasks(mask, packed) : mask;
    }
    return merge(root.args[0], root.args[1]);
}
function mergeWrappingHalves(root, width, resolve, operation, lane, shift, inputs, signedResult) {
    const wide = width * 2;
    const type = "i" + width;
    const make = (op, args, type) => intrinsic(root.range, "v128", op, args, type);
    function unwrap(expr) {
        const op = resolve(expr);
        if (!op || op.args.length !== 2 || operation(op) !== "and")
            return;
        function isMask(expr) {
            const mask = resolve(expr, false);
            if (mask?.args.length !== 1 || lane(mask) !== `splat<i${wide}>` ||
                !(mask.args[0] instanceof IntegerLiteralExpression) ||
                i64_to_f64(mask.args[0].value) !== 2 ** width - 1)
                return false;
            resolve(expr);
            return true;
        }
        const [a, b] = op.args;
        return isMask(b) ? a : isMask(a) ? b : undefined;
    }
    function extended(expr, part) {
        const input = expr.args[0];
        if (expr.args.length !== 1 || !(input instanceof IdentifierExpression))
            return;
        const op = lane(expr);
        if (op === `extend_${part}<i${width}>`)
            return { input, signed: true };
        if (op === `extend_${part}<u${width}>`)
            return { input, signed: false };
        return undefined;
    }
    function sameInput(a, b) {
        if (!a || !b || a.input.text !== b.input.text)
            return;
        inputs.add(a.input.text);
        return Node.createIdentifierExpression(a.input.text, root.range);
    }
    function count(expr) {
        if (!(expr instanceof IntegerLiteralExpression))
            return -1;
        const value = i64_to_f64(expr.value);
        return value >= 0 && value <= 0x7fffffff ? value & (wide - 1) : -1;
    }
    function rightShift(a, b, masked) {
        if (a.args.length !== 2 || b.args.length !== 2)
            return;
        const op = shift(a);
        if ((op !== `shr<i${wide}>` && op !== `shr<u${wide}>`) || op !== shift(b))
            return;
        const n = count(a.args[1]);
        if (n < 0 || n !== count(b.args[1]))
            return;
        const lo = resolve(a.args[0]), hi = resolve(b.args[0]);
        const first = lo && extended(lo, "low"), second = hi && extended(hi, "high");
        if (!first || !second || first.signed !== second.signed)
            return;
        const amount = masked ? (n < width ? n : undefined)
            : narrowRightShift(width, n, first.signed, op === `shr<i${wide}>`, signedResult);
        if (amount === undefined)
            return;
        const input = sameInput(first, second);
        if (!input || amount === 0)
            return input;
        return make("shr", [input, Node.createIntegerLiteralExpression(i64_new(amount), root.range)], first.signed ? type : "u" + width);
    }
    const first = resolve(root.args[0]), second = first && resolve(root.args[1]);
    const shifted = first && second && rightShift(first, second, false);
    if (shifted || signedResult)
        return shifted;
    let budget = 48, foundShift = false;
    function merge(a, b) {
        if (--budget < 0)
            return;
        const lo = resolve(a), hi = resolve(b);
        if (!lo || !hi)
            return;
        const first = extended(lo, "low"), second = extended(hi, "high");
        if (first && second)
            return sameInput(first, second);
        if (lo.args.length !== 2 || hi.args.length !== 2)
            return;
        const [x, y] = lo.args, [z, w] = hi.args;
        const shifted = shift(lo);
        if (shifted && shifted === shift(hi)) {
            const n = count(y);
            if (n < 0 || n >= width || n !== count(w))
                return;
            foundShift = true;
            const amount = Node.createIntegerLiteralExpression(i64_new(n), root.range);
            if (shifted === `shl<i${wide}>` || shifted === `shl<u${wide}>`) {
                const input = merge(x, z);
                if (input)
                    return make("shl", [input, amount], type);
            }
            else
                return rightShift(lo, hi, true);
            return;
        }
        const bitwise = operation(lo);
        const arithmetic = /^(add|sub|mul)<i(16|32)>$/.exec(lane(lo) ?? "");
        const bits = bitwise === operation(hi) && bitwise && ["and", "or", "xor"].includes(bitwise) ? bitwise : undefined;
        const math = arithmetic && lane(lo) === lane(hi) && Number(arithmetic[2]) === wide &&
            (arithmetic[1] !== "mul" || width === 16) ? arithmetic[1] : undefined;
        const op = bits ?? math;
        if (!op)
            return;
        const left = merge(x, z), right = left && merge(y, w);
        if (left && right)
            return make(op, [left, right], math ? type : undefined);
        return undefined;
    }
    const low = unwrap(root.args[0]), high = low && unwrap(root.args[1]);
    const result = low && high && merge(low, high);
    return foundShift ? result : undefined;
}
