import { AssertionExpression, BinaryExpression, BlockStatement, CallExpression, ExpressionStatement, ForStatement, IdentifierExpression, IntegerLiteralExpression, ParenthesizedExpression, UnaryPostfixExpression, UnaryPrefixExpression, VariableStatement, WhileStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";
import { simdTarget } from "./target.js";
import { wordFor } from "./word-map-fusion.js";
export function wordStreamName(expr) {
    return expr instanceof IdentifierExpression ? expr.text : undefined;
}
export function wordCursorLayout(tuned = false) {
    const setting = process.env["AS_SIMD_WORD_CURSOR_LAYOUT"];
    if (setting === "forward" || setting === "end" || setting === "relative")
        return setting;
    if (setting === undefined && tuned && simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "wago")
        return "end";
    return undefined;
}
export function emitWordCursorLoop(cursors, width, layout, emit) {
    const step = width * 16;
    if (!layout)
        return `while (dst != stop) {
    ${emit(cursors)}
    ${cursors.map(cursor => `${cursor} += ${step};`).join("\n")}
  }`;
    const end = layout === "end";
    const addresses = cursors.map(cursor => `${cursor}Group`);
    if (layout === "relative") {
        const sources = cursors.filter(cursor => cursor !== "dst");
        return `{
      ${sources.map(src => `const ${src}Distance = ${src} - dst;`).join("\n")}
      while (dst != stop) {
        ${sources.map(src => `const ${src}Group = dst + ${src}Distance;`).join("\n")}
        ${emit(cursors.map((cursor, i) => cursor === "dst" ? cursor : addresses[i]))}
        dst += ${step};
      }
    }`;
    }
    const bases = end ? cursors.map(cursor => `${cursor}Limit`) : cursors;
    return `{
    const cursorBytes = usize(done) << 4;
    ${end ? bases.map((base, i) => `const ${base} = ${cursors[i]} + cursorBytes;`).join("\n") : ""}
    let cursorOffset: usize = ${end ? "0 - cursorBytes" : "0"};
    while (cursorOffset != ${end ? "0" : "cursorBytes"}) {
      ${addresses.map((address, i) => `const ${address} = ${bases[i]} + cursorOffset;`).join("\n")}
      ${emit(addresses)}
      cursorOffset += ${step};
    }
  }`;
}
export function wordStreamLoops(fn, count, allowAliases = false, localCursors = false) {
    if (!(fn.body instanceof BlockStatement))
        return [];
    const params = new Map(fn.signature.parameters.map(param => [param.name.text, param.type]));
    const activePointers = localCursors ? new Set() : undefined;
    const result = [];
    for (const loop of fn.body.statements) {
        if (activePointers && loop instanceof VariableStatement) {
            for (const declaration of loop.declarations) {
                const initializer = declaration.initializer;
                if (!(declaration.flags & 16) || !initializer)
                    continue;
                const base = initializer instanceof BinaryExpression &&
                    (initializer.operator === 81 || initializer.operator === 82) &&
                    initializer.right instanceof IntegerLiteralExpression &&
                    i64_to_f64(initializer.right.value) >= 0 && i64_to_f64(initializer.right.value) <= 0x7fffffff
                    ? initializer.left : initializer;
                const source = wordStreamName(base);
                const inferred = !declaration.type && source &&
                    (activePointers.has(source) || simpleType(params.get(source), "usize"));
                if (simpleType(declaration.type ?? undefined, "usize") || inferred)
                    activePointers.add(declaration.name.text);
            }
        }
        if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement))
            continue;
        const body = loop.body.statements;
        const storeIndex = body.length - count - 1;
        if (storeIndex < 0 || (!allowAliases && storeIndex !== 0))
            continue;
        const aliases = new Map();
        for (const init of body.slice(0, storeIndex)) {
            if (!(init instanceof VariableStatement))
                break;
            const [decl] = init.declarations;
            if (init.declarations.length !== 1 || !(decl.flags & 8) || !decl.initializer ||
                (decl.type && !simpleType(decl.type, "v128")) || params.has(decl.name.text) || activePointers?.has(decl.name.text) ||
                aliases.has(decl.name.text))
                break;
            aliases.set(decl.name.text, decl.initializer);
        }
        if (aliases.size !== storeIndex)
            continue;
        const { condition } = loop;
        if (!(condition instanceof UnaryPostfixExpression) || condition.operator !== 88)
            continue;
        const blocks = wordStreamName(condition.operand);
        if (!blocks || !simpleType(params.get(blocks), "u32"))
            continue;
        const [store, ...advances] = body.slice(storeIndex);
        const call = store instanceof ExpressionStatement ? store.expression : undefined;
        if (!(call instanceof CallExpression) || call.args.length !== 2)
            continue;
        const dst = wordStreamName(call.args[0]);
        if (!dst)
            continue;
        const cursors = advances.flatMap(statement => {
            const expr = statement instanceof ExpressionStatement ? statement.expression : undefined;
            if (!(expr instanceof BinaryExpression) || expr.operator !== 102 ||
                !(expr.right instanceof IntegerLiteralExpression) || i64_to_f64(expr.right.value) !== 16)
                return [];
            const cursor = wordStreamName(expr.left);
            return cursor && (simpleType(params.get(cursor), "usize") || activePointers?.has(cursor)) ? [cursor] : [];
        });
        if (cursors.length === count && new Set(cursors).size === count && cursors.includes(dst))
            result.push({ loop, call, dst, cursors, blocks, aliases });
    }
    return result;
}
export function wordStreamSetup({ loop, dst, blocks, cursors }, sources, helper, statement, complete = false) {
    const done = helper + "Done";
    const advances = cursors.map(cursor => `${cursor} += usize(${done}) << 4;`);
    const advance = statement(`{
    const ${done} = ${helper}(${[dst, ...sources, blocks].join(", ")});
    ${advances.join("\n")}
    ${blocks} ${complete ? "= u32.MAX_VALUE" : "-= " + done};
  }`);
    if (!complete)
        return { loop, setup: advance };
    const setup = statement("if (ASC_FEATURE_THREADS || sizeof<usize>() != 4) {} else {}");
    setup.ifTrue = loop;
    setup.ifFalse = advance;
    return { loop, setup, replace: true };
}
export function wordIndexedStreams(fn, allowLocals = false, allowRange = false, allowByteStride = false, allowSignedZero = false, body = fn.body) {
    if (!(body instanceof BlockStatement))
        return [];
    const params = new Map(fn.signature.parameters.map(param => [param.name.text, param.type]));
    const result = [];
    const unwrap = (expr) => {
        while (expr instanceof ParenthesizedExpression)
            expr = expr.expression;
        return expr;
    };
    for (const loop of body.statements) {
        if (!(loop instanceof ForStatement))
            continue;
        const form = wordFor(loop, true, allowRange, allowByteStride, allowSignedZero);
        if (!form || !simpleType(params.get(form.blocks), form.type) || params.has(form.i) ||
            (form.first !== undefined && !simpleType(params.get(form.first), form.type)) ||
            form.statements.length < 1 || form.statements.length > (allowLocals ? 9 : 2))
            continue;
        const index = (expr) => {
            const value = unwrap(expr);
            if (wordStreamName(value) === form.i)
                return true;
            if (form.byteStride && value instanceof AssertionExpression && simpleType(value.toType ?? undefined, "usize"))
                return wordStreamName(unwrap(value.expression)) === form.i;
            return value instanceof CallExpression && wordStreamName(value.expression) === "usize" &&
                !value.typeArguments?.length && value.args.length === 1 && wordStreamName(unwrap(value.args[0])) === form.i;
        };
        const offset = (expr) => {
            if (form.byteStride)
                return index(expr);
            const value = unwrap(expr);
            if (!(value instanceof BinaryExpression))
                return false;
            const literal = (expr, n) => {
                const value = unwrap(expr);
                return value instanceof IntegerLiteralExpression && i64_to_f64(value.value) === n;
            };
            return value.operator === 89 && index(value.left) && literal(value.right, 4) ||
                value.operator === 84 && (index(value.left) && literal(value.right, 16) ||
                    index(value.right) && literal(value.left, 16));
        };
        const store = form.statements[form.statements.length - 1];
        const call = store instanceof ExpressionStatement ? store.expression : undefined;
        if (!(call instanceof CallExpression) || call.args.length !== 2)
            continue;
        const locals = [];
        let offsetName;
        const names = new Set([form.i, ...params.keys()]);
        for (const [i, statement] of form.statements.slice(0, -1).entries()) {
            if (!(statement instanceof VariableStatement) || statement.declarations.length !== 1)
                break;
            const [decl] = statement.declarations;
            const name = decl.name.text;
            if (!(decl.flags & 8) || !decl.initializer || names.has(name))
                break;
            if (i === 0 && offset(decl.initializer) &&
                (!decl.type || simpleType(decl.type, "usize") || simpleType(decl.type, "u32"))) {
                offsetName = name;
            }
            else if (allowLocals && (!decl.type || simpleType(decl.type, "v128"))) {
                locals.push({ name, initializer: decl.initializer, statement });
            }
            else
                break;
            names.add(name);
        }
        if (locals.length + Number(offsetName !== undefined) !== form.statements.length - 1)
            continue;
        const pointer = (expr) => {
            const value = unwrap(expr);
            if (!(value instanceof BinaryExpression) || value.operator !== 81)
                return;
            for (const [base, delta] of [[value.left, value.right], [value.right, value.left]]) {
                const name = wordStreamName(unwrap(base));
                if (name && simpleType(params.get(name), "usize") &&
                    (offset(delta) || offsetName !== undefined && wordStreamName(unwrap(delta)) === offsetName))
                    return name;
            }
            return undefined;
        };
        const dst = pointer(call.args[0]);
        if (dst)
            result.push({
                loop, parent: body, index: form.i, first: form.first, type: form.type, byteStride: form.byteStride,
                call, dst, blocks: form.blocks, pointer, locals,
            });
    }
    return result;
}
export function indexedWordLocals({ call, locals }, reuse = false) {
    return resolveWordLocals(call.args[1], locals.map(({ name, initializer }) => [name, initializer]), reuse);
}
export function resolveWordLocals(value, locals, reuse = false) {
    const bindings = new Map(Array.from(locals, ([name, initializer], index) => [name, { initializer, index }]));
    const consumed = new Set();
    function visit(expr, before) {
        if (expr instanceof IdentifierExpression) {
            const binding = bindings.get(expr.text);
            if (!binding)
                return true;
            if (binding.index >= before)
                return false;
            if (consumed.has(expr.text))
                return reuse;
            consumed.add(expr.text);
            return visit(binding.initializer, binding.index);
        }
        if (expr instanceof CallExpression)
            return expr.args.every(arg => visit(arg, before));
        if (expr instanceof ParenthesizedExpression)
            return visit(expr.expression, before);
        if (expr instanceof UnaryPostfixExpression || expr instanceof UnaryPrefixExpression)
            return visit(expr.operand, before);
        if (expr instanceof BinaryExpression)
            return visit(expr.left, before) && visit(expr.right, before);
        return true;
    }
    if (!visit(value, bindings.size) || consumed.size !== bindings.size)
        return;
    return (expr) => {
        for (;;) {
            if (expr instanceof ParenthesizedExpression)
                expr = expr.expression;
            else if (expr instanceof IdentifierExpression) {
                const binding = bindings.get(expr.text);
                if (!binding)
                    return expr;
                expr = binding.initializer;
            }
            else
                return expr;
        }
    };
}
export function wordRangeCount(first, end) {
    return first === undefined ? end : `(${first} < ${end} ? u32(${end}) - u32(${first}) : 0)`;
}
export function wordIndexedSpan({ byteStride, blocks, first, type }) {
    if (!byteStride)
        return {
            count: wordRangeCount(type === "i32" ? first ?? "0" : first, blocks),
            displacement: first === undefined ? "" : ` + (usize(${first}) << 4)`,
            wrapLimit: undefined,
        };
    const distance = wordRangeCount(type === "i32" ? first ?? "0" : first, blocks);
    return {
        count: `((${distance} + 15) >>> 4)`,
        displacement: first === undefined ? "" : ` + usize(${first})`,
        wrapLimit: type === "i32" ? "0x7ffffff0" : "0xfffffff0",
    };
}
export function wordIndexedSetup(stream, sources, helper, statement, ordered) {
    const { loop, index, dst, blocks, first, type, byteStride } = stream;
    const { count, displacement, wrapLimit } = wordIndexedSpan(stream);
    const args = [[dst, ...sources].map(pointer => pointer + displacement).join(", "), count].join(", ");
    const memoryGuard = "ASC_FEATURE_THREADS || sizeof<usize>() != 4";
    const guard = wrapLimit ? `${memoryGuard} || ${blocks} > ${wrapLimit}` : memoryGuard;
    if (ordered) {
        const setup = statement(`if (${guard}) {} else ${ordered}(${args});`);
        setup.ifTrue = loop;
        return { loop, setup, replace: true };
    }
    const processed = byteStride ? `(${helper}(${args}) << 4)` : `${helper}(${args})`;
    let resume = first === undefined ? processed : `${type}(u32(${first}) + ${processed})`;
    if (byteStride)
        resume = `(${guard} ? ${first ?? "0"} : ${type}(${resume}))`;
    const setup = statement(`for (let ${index}: ${type} = ${resume};
    ${index} < ${blocks}; ${byteStride ? `${index} += 16` : `++${index}`}) {}`);
    setup.body = loop.body;
    return { loop, setup, replace: true };
}
