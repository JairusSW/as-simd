import { BinaryExpression, BlockStatement, CallExpression, ExpressionStatement, IdentifierExpression, IntegerLiteralExpression, Node, ReturnStatement, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";
function pureAddress(expr) {
    return expr instanceof IdentifierExpression || expr instanceof IntegerLiteralExpression ||
        (expr instanceof BinaryExpression && [81, 82, 84,
            89].includes(expr.operator) && pureAddress(expr.left) && pureAddress(expr.right));
}
export function foldWordNarrowing(fn, injected, operation, lane, shift, averages, differences, gains = false) {
    let average = false, gain = false;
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
                if (declaration.flags & 8 && declaration.initializer) {
                    aliases.set(declaration.name.text, { value: declaration.initializer, statement });
                    continue;
                }
            }
            const expr = statement instanceof ExpressionStatement ? statement.expression : undefined;
            const store = expr instanceof CallExpression && operation(expr) === "store" && expr.args.length === 2 &&
                pureAddress(expr.args[0]) ? expr : undefined;
            const value = store ? store.args[1] : statement instanceof ReturnStatement ? statement.value : null;
            const folded = value && matchNarrowing(value, aliases, references, lane, shift, averages, differences, gains);
            aliases.clear();
            if (!folded)
                continue;
            const { bytes, signed, rounding, inputs, used } = folded;
            const gainFactor = folded.gain;
            const ns = bytes ? "i8x16" : "i16x8";
            if (rounding === undefined ? !injected.includes("v128") :
                !injected.includes(ns) || ((signed || !rounding) && !injected.includes("v128")))
                continue;
            if (!block.statements.slice(index - used.size, index).every(stmt => used.has(stmt)))
                continue;
            const range = value.range;
            const id = (name) => Node.createIdentifierExpression(name, range);
            const call = (ns, method, args, lane) => Node.createCallExpression(Node.createPropertyAccessExpression(id(ns), id(method), range), lane ? [Node.createNamedType(Node.createSimpleTypeName(lane, range), null, false, range)] : null, args, range);
            const low = bytes ? 0x80 : 0x8000;
            const bias = (signed ? low : 0) ^ (rounding ? 0 : low * 2 - 1);
            const adjust = (value) => bias
                ? call("v128", "xor", [value, call(ns, "splat", [
                        bias >= low
                            ? Node.createUnaryPrefixExpression(82, Node.createIntegerLiteralExpression(i64_new(low * 2 - bias), range), range)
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
    return { average, gain };
}
function matchNarrowing(expr, aliases, references, lane, shift, averages, differences, gains) {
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
    function operands(terms, part) {
        const left = call(terms[0]), right = call(terms[1]);
        if (!left || !right || left.args.length !== 1 || right.args.length !== 1)
            return;
        const [a] = left.args, [b] = right.args;
        const signed = lane(left) === `extend_${part}<i${width}>`;
        const extend = `extend_${part}<${signed ? "i" : "u"}${width}>`;
        if (lane(left) !== extend || lane(right) !== extend ||
            !(a instanceof IdentifierExpression) || !(b instanceof IdentifierExpression))
            return;
        return { a, b, signed };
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
