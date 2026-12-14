import { CallExpression, IntegerLiteralExpression, UnaryPrefixExpression, } from "assemblyscript/dist/assemblyscript.js";
import { wordStreamLoops, wordStreamName, wordStreamSetup } from "./word-stream-loop.js";
function integer(expr) {
    if (expr instanceof IntegerLiteralExpression)
        return i64_to_f64(expr.value);
    if (expr instanceof UnaryPrefixExpression && expr.operator === 82 &&
        expr.operand instanceof IntegerLiteralExpression)
        return -i64_to_f64(expr.operand.value);
    return undefined;
}
function uniformBound(expr, bits, operation) {
    if (!(expr instanceof CallExpression) || expr.args.length !== 1 ||
        ![`splat<i${bits}>`, `splat<u${bits}>`].includes(operation(expr) ?? ""))
        return;
    const value = integer(expr.args[0]);
    if (value === undefined || !Number.isSafeInteger(value))
        return;
    const width = BigInt(bits);
    return `u64(0x${(BigInt.asUintN(Number(bits), BigInt(value)) *
        (0xffffffffffffffffn / ((1n << width) - 1n))).toString(16)})`;
}
function unaryMap(expr, prefix, vector, lane) {
    function load(value) {
        return value instanceof CallExpression && vector(value) === "load" && !value.typeArguments?.length &&
            value.args.length === 1 ? wordStreamName(value.args[0]) : undefined;
    }
    const name = lane(expr) ?? "";
    const abs = /^abs<(i(?:8|16|32))>$/.exec(name);
    if (abs && expr.args.length === 1) {
        const src = load(expr.args[0]);
        if (src)
            return { src, apply: (word) => `${prefix}.absoluteWord<${abs[1]}>(${word})` };
    }
    const binary = /^(add_sat|sub_sat|lt|le|gt|ge)<([iu])(8|16|32)>$/.exec(name);
    if (!binary || expr.args.length !== 2)
        return;
    const [, op, sign, bits] = binary;
    const left = load(expr.args[0]);
    const src = left ?? load(expr.args[1]);
    const bound = uniformBound(expr.args[left ? 1 : 0], bits, lane);
    if (!src || !bound)
        return;
    const type = sign + bits;
    const yes = (value) => value ? "bool" : "i32";
    if (op === "add_sat" || op === "sub_sat") {
        if (sign !== "u" || bits === "32" || op === "sub_sat" && !left)
            return;
        return { src, apply: (word) => `${prefix}.uniformSaturationWord<${type}, ${yes(op === "sub_sat")}>(${word}, ${bound})` };
    }
    const reverse = (op === "lt" || op === "ge") === !!left;
    const invert = op === "ge" || op === "le";
    return { src, apply: (word) => `${prefix}.greaterThanUniformWord<${type}, ${yes(reverse)}, ${yes(invert)}>(${word}, ${bound})` };
}
export function streamWordUnary(fn, prefix, width, vector, lane, definitions, statement) {
    const result = [];
    for (const stream of wordStreamLoops(fn, 2)) {
        const expr = stream.call.args[1];
        if (vector(stream.call) !== "store" || stream.call.typeArguments?.length || !(expr instanceof CallExpression))
            continue;
        const map = unaryMap(expr, prefix, vector, lane);
        if (!map || map.src === stream.dst || !stream.cursors.includes(map.src))
            continue;
        const name = `${prefix}UnaryStream${definitions.length}`;
        const words = Array.from({ length: width * 2 }, (_, i) => i * 8);
        const computes = words.map((offset, i) => `const v${i} = ${map.apply(`load<u64>(src, ${offset})`)};`);
        const stores = words.map((offset, i) => `store<u64>(dst, v${i}, ${offset});`);
        definitions.push(`
      function ${name}(dst: usize, src: usize, blocks: u32): u32 {
        if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 16 || blocks >= 0x10000000) return 0;
        const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
        const srcEnd = u64(src) + span;
        if (srcEnd > limit || u64(dst) + span > limit || (dst > src && u64(dst) < srcEnd)) return 0;
        const done = blocks & ${~(width - 1)};
        const stop = dst + (usize(done) << 4);
        while (dst != stop) {
          ${computes.join("\n")}
          ${stores.join("\n")}
          src += ${16 * width};
          dst += ${16 * width};
        }
        return done;
      }
    `);
        result.push(wordStreamSetup(stream, [map.src], name, statement));
    }
    return result;
}
