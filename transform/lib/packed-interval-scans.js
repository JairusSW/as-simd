import { BinaryExpression, BlockStatement, CallExpression, DeclarationStatement, ExpressionStatement, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement, IntegerLiteralExpression, ParameterNode, ParenthesizedExpression, ReturnStatement, Source, Tokenizer, TypeParameterNode, VariableStatement, WhileStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
const lanes = new Set(["i8x16", "i16x8", "i32x4"]);
const reserved = new Set(["usize", "u64", "v128", "load", "ctz", ...lanes]);
const word = 0xffffffffffffffffn;
function unwrap(expr) {
    while (expr instanceof ParenthesizedExpression)
        expr = expr.expression;
    return expr;
}
function name(expr) {
    const value = unwrap(expr);
    return value instanceof IdentifierExpression ? value.text : undefined;
}
function integer(expr) {
    const value = unwrap(expr);
    return value instanceof IntegerLiteralExpression ? BigInt(i64_to_string(value.value, true)) : undefined;
}
function binary(expr, operator) {
    const value = unwrap(expr);
    return value instanceof BinaryExpression && value.operator === operator ? value : undefined;
}
function call(expr, callee) {
    const value = unwrap(expr);
    return value instanceof CallExpression && name(value.expression) === callee && value.args.length === 1 ? value : undefined;
}
function declaration(stmt) {
    return stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
}
function update(stmt, operator, variable) {
    const add = stmt instanceof ExpressionStatement && binary(stmt.expression, operator);
    return !!add && name(add.left) === variable && integer(add.right) === 8n;
}
function matchInterval(lowWord, biasWord, keepWord) {
    for (const bits of [8, 16, 32]) {
        const laneMask = (1n << BigInt(bits)) - 1n;
        const repeat = word / laneMask;
        const low = lowWord & laneMask, bias = biasWord & laneMask, keep = keepWord & laneMask;
        if (lowWord !== repeat * low || biasWord !== repeat * bias || keepWord !== repeat * keep)
            continue;
        const free = laneMask ^ keep;
        if (!keep || !free || (free & (free + 1n)) || bias > free || low + free > laneMask)
            continue;
        return { bits, low: BigInt.asIntN(bits, low), limit: free - bias };
    }
    return undefined;
}
function scan(loop, previous, pointers) {
    const remaining = declaration(previous);
    const range = remaining && binary(remaining.initializer, 82);
    const ptr = range && name(range.right), end = range && name(range.left);
    if (!remaining || !(remaining.flags & 16) ||
        (remaining.type && !simpleType(remaining.type, "usize")) ||
        !ptr || !end || ptr === end || !pointers.has(ptr) || !pointers.has(end))
        return;
    const rest = remaining.name.text;
    const limit = binary(loop.condition, 75);
    if (!limit || name(limit.left) !== rest || integer(limit.right) !== 8n ||
        !(loop.body instanceof BlockStatement) || loop.body.statements.length !== 5)
        return;
    const [wordDecl, stopDecl, hit, advance, consume] = loop.body.statements;
    if (!update(advance, 102, ptr) || !update(consume, 103, rest))
        return;
    const difference = declaration(wordDecl), stop = declaration(stopDecl);
    if (!difference || !stop || !(difference.flags & 8) || !(stop.flags & 8) ||
        [difference, stop].some(local => local.type && !simpleType(local.type, "u64")))
        return;
    const delta = binary(difference.initializer, 82);
    const read = delta && call(delta.left, "load");
    const low = delta && integer(delta.right);
    if (!read || read.typeArguments?.length !== 1 || !simpleType(read.typeArguments[0], "u64") ||
        name(read.args[0]) !== ptr || low === undefined)
        return;
    const mask = binary(stop.initializer, 92);
    const union = mask && binary(mask.left, 93);
    const sum = union && binary(union.right, 81);
    const value = difference.name.text;
    const keep = mask && integer(mask.right), bias = sum && integer(sum.right);
    if (!union || name(union.left) !== value || !sum || name(sum.left) !== value ||
        keep === undefined || bias === undefined)
        return;
    const interval = matchInterval(low, bias, keep);
    if (!interval || !(hit instanceof IfStatement) || hit.ifFalse ||
        name(hit.condition) !== stop.name.text || !(hit.ifTrue instanceof ReturnStatement))
        return;
    const jump = binary(hit.ifTrue.value, 81);
    if (!jump || name(jump.left) !== ptr)
        return;
    const byteShift = Math.log2(interval.bits / 8);
    const scale = byteShift ? binary(jump.right, 89) : undefined;
    if (byteShift && (!scale || integer(scale.right) !== BigInt(byteShift)))
        return;
    const lane = binary(scale ? scale.left : jump.right, 90);
    const cast = lane && call(lane.left, "usize");
    const zeros = cast && call(cast.args[0], "ctz");
    if (!lane || integer(lane.right) !== BigInt(Math.log2(interval.bits)) ||
        !cast || cast.typeArguments?.length || !zeros || zeros.typeArguments?.length ||
        name(zeros.args[0]) !== stop.name.text)
        return;
    return { ...interval, ptr, rest, byteShift };
}
export function schedulePackedIntervals(parser) {
    let count = 0;
    for (const owner of parser.sources) {
        if (!owner.text.includes("ctz") || !owner.text.includes("u64"))
            continue;
        let shadowed = false;
        for (const stmt of owner.statements)
            walk(stmt, node => {
                if ((node instanceof DeclarationStatement || node instanceof ParameterNode || node instanceof TypeParameterNode) &&
                    reserved.has(node.name.text) ||
                    node instanceof ImportStatement && (reserved.has(node.namespaceName?.text ?? "") ||
                        node.declarations?.some(decl => reserved.has(decl.name.text))))
                    shadowed = true;
            });
        if (shadowed)
            continue;
        for (const fn of owner.statements) {
            if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement))
                continue;
            if (!fn.signature.returnType || !simpleType(fn.signature.returnType, "usize"))
                continue;
            const pointers = new Set(fn.signature.parameters.filter(param => simpleType(param.type, "usize"))
                .map(param => param.name.text));
            for (const [index, loop] of fn.body.statements.entries()) {
                if (!(loop instanceof WhileStatement))
                    continue;
                const matched = scan(loop, fn.body.statements[index - 1], pointers);
                if (!matched || !(loop.body instanceof BlockStatement))
                    continue;
                const { bits, low, limit, ptr, rest, byteShift } = matched;
                const vector = `i${bits}x${128 / bits}`;
                const invalid = ptr === "invalid" || rest === "invalid" ? "__asSimdInvalid" : "invalid";
                if (ptr === invalid || rest === invalid)
                    continue;
                const laneOffset = `ctz(${vector}.bitmask(${invalid}))${byteShift ? ` << ${byteShift}` : ""}`;
                const source = new Source(0, owner.normalizedPath, `
          function __asSimdInterval(): void {
            if (${rest} >= 16 && ((${ptr} - 1) & 65535) < 65520) {
              const ${invalid} = ${vector}.gt_u(${vector}.sub(v128.load(${ptr}), ${vector}.splat(${low})), ${vector}.splat(${limit}));
              if (v128.any_true(${invalid})) return ${ptr} + usize(${laneOffset});
              ${ptr} += 16;
              ${rest} -= 16;
            }
          }
        `);
                const previous = parser.currentSource;
                parser.currentSource = owner;
                try {
                    const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
                    if (fragment instanceof FunctionDeclaration && fragment.body instanceof BlockStatement) {
                        loop.body.statements.push(...fragment.body.statements);
                        count++;
                    }
                }
                finally {
                    parser.currentSource = previous;
                }
            }
        }
    }
    return count;
}
