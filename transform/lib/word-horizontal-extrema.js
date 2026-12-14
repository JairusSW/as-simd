import { BinaryExpression, BlockStatement, CallExpression, DecoratorKind, ExpressionStatement, ForStatement, FunctionDeclaration, IfStatement, IntegerLiteralExpression, Node, ParenthesizedExpression, PropertyAccessExpression, ReturnStatement, UnaryPostfixExpression, VariableStatement, WhileStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";
import { wordLaneRead } from "./word-scalar-reads.js";
import { wordFor, wordMapOffset } from "./word-map-fusion.js";
import { wordStreamName as name } from "./word-stream-loop.js";
const scalars = ["i32", "u32"];
function scalarType(node) {
    return scalars.find(type => simpleType(node, type));
}
function matchTree(statements, expression, vector, accumulator, type, injected) {
    const bindings = new Map([[accumulator, { lanes: 0, seed: true }]]);
    let comparator;
    let width = 0;
    const unsigned = type === "u32";
    function read(expr, depth = 0) {
        if (depth > 24)
            return;
        if (expr instanceof ParenthesizedExpression)
            return read(expr.expression, depth + 1);
        const id = name(expr);
        if (id !== undefined)
            return bindings.get(id);
        if (!(expr instanceof CallExpression) || expr.args.length !== 2)
            return;
        const op = name(expr.expression);
        if (op === "min" || op === "max") {
            if ((comparator && comparator !== op) || expr.typeArguments?.length !== 1 ||
                !simpleType(expr.typeArguments[0], type))
                return;
            comparator = op;
            const a = read(expr.args[0], depth + 1), b = read(expr.args[1], depth + 1);
            if (!a || !b || (a.lanes & b.lanes) || (a.seed && b.seed))
                return;
            return { lanes: a.lanes | b.lanes, seed: a.seed || b.seed };
        }
        const lane = wordLaneRead(expr, injected);
        if (!lane || name(lane.input) !== vector || !/^[iu](8|16|32)$/.test(lane.type) ||
            (width && lane.width !== width) ||
            (lane.width !== 32 && lane.type.startsWith("u") !== unsigned))
            return;
        width = lane.width;
        return { lanes: 1 << lane.lane, seed: false };
    }
    for (const statement of statements) {
        if (!(statement instanceof VariableStatement))
            return;
        for (const decl of statement.declarations) {
            const id = decl.name.text;
            if (!decl.initializer || !(decl.flags & 8) || id === vector || bindings.has(id) ||
                (decl.type && !simpleType(decl.type, type)))
                return;
            const value = read(decl.initializer);
            if (!value)
                return;
            bindings.set(id, value);
        }
    }
    const uses = read(expression);
    if (!comparator || !width || !uses?.seed || uses.lanes !== (1 << (128 / width)) - 1)
        return;
    return { type, lane: (unsigned ? "u" : "i") + width, comparator, width };
}
export function wordExtremaHelpers(source, injected) {
    const result = new Map();
    for (const candidate of source.statements) {
        if (!(candidate instanceof FunctionDeclaration) || candidate.typeParameters?.length ||
            candidate.flags & (2 | 4) ||
            candidate.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline) ||
            !(candidate.body instanceof BlockStatement))
            continue;
        const type = scalarType(candidate.signature.returnType);
        const params = candidate.signature.parameters;
        if (!type || params.length !== 2 || params.some(p => p.parameterKind !== 0 || p.initializer))
            continue;
        const vectorParam = params.findIndex(p => simpleType(p.type, "v128"));
        if (vectorParam < 0 || !simpleType(params[1 - vectorParam].type, type))
            continue;
        const statements = candidate.body.statements;
        const last = statements.at(-1);
        if (!(last instanceof ReturnStatement) || !last.value || statements.length > 25)
            continue;
        const shape = matchTree(statements.slice(0, -1), last.value, params[vectorParam].name.text, params[1 - vectorParam].name.text, type, injected);
        if (shape)
            result.set(candidate.name.text, { ...shape, vectorParam });
    }
    return result;
}
function ordinaryLoad(expr) {
    if (expr instanceof CallExpression && expr.args.length === 1 &&
        expr.expression instanceof PropertyAccessExpression && name(expr.expression.expression) === "v128" &&
        expr.expression.property.text === "load" && !expr.typeArguments?.length)
        return expr;
    return undefined;
}
function assignment(statement) {
    const expr = statement instanceof ExpressionStatement ? statement.expression : undefined;
    return expr instanceof BinaryExpression && expr.operator === 101 ? expr : undefined;
}
function constant(statement) {
    if (!(statement instanceof VariableStatement) || statement.declarations.length !== 1)
        return;
    const decl = statement.declarations[0];
    return decl.flags & 8 ? decl : undefined;
}
function unparenthesized(expr) {
    while (expr instanceof ParenthesizedExpression)
        expr = expr.expression;
    return expr;
}
function helperBody(prefix, helper, shape, mode) {
    const { type, width, lane, comparator } = shape;
    const max = comparator === "max";
    const limit = 2 ** (width - (type === "i32" ? 1 : 0));
    const neutral = max ? type === "i32" ? -limit : 0 : limit - 1;
    const scalar = (mode === "scalar32" || mode === "direct32") && width === 32;
    const unit = scalar ? 4 : 8;
    const group = mode === "packed" ? 1 : 2;
    const words = 16 / unit;
    const count = words * group;
    const combine = (a, b) => scalar ? `${comparator}<${type}>(${a}, ${b})` :
        `${prefix}.borrowExtremum<${lane}, ${max ? "bool" : "i32"}, bool>(${a}, ${b})`;
    const seedWord = scalar ? String(neutral) :
        "0x" + BigInt.asUintN(width, BigInt(neutral)).toString(16).padStart(width / 4, "0").repeat(64 / width);
    const accumulator = scalar ? type : "u64";
    const at = (i) => `w${i}`;
    const step = (i) => {
        const ptr = i < words ? "src" : "(src + 16)";
        return `${at(i)} = ${combine(at(i), `load<${accumulator}>(${ptr}, ${(i % words) * unit})`)};`;
    };
    const finish = Array.from({ length: count }, (_, i) => at(i)).reduce(combine);
    const masks = [];
    if (!scalar)
        for (let shift = 32; shift >= width; shift /= 2)
            masks.push(`best = ${combine("best", `best >> ${shift}`)};`);
    return `
    function ${helper}(src: usize, count: u32, seed: ${type}): ${type} {
      ${Array.from({ length: count }, (_, i) => `let ${at(i)}: ${accumulator} = ${seedWord};`).join("\n")}
      while (count >= ${group}) {
        ${Array.from({ length: count }, (_, i) => step(i)).join("\n")}
        src += ${16 * group};
        count -= ${group};
      }
      ${group === 1 ? "" : `if (count != 0) { ${Array.from({ length: words }, (_, i) => step(i)).join("\n")} }`}
      let best = ${finish};
      ${masks.join("\n")}
      return ${comparator}<${type}>(seed, ${lane}(best));
    }
  `;
}
export function streamWordExtrema(fn, prefix, mode, helpers, injected, shadowed, definitions, statement) {
    if (!(fn.body instanceof BlockStatement))
        return [];
    const types = new Map(fn.signature.parameters.map(param => [param.name.text, param.type]));
    const scalarLocals = new Map();
    for (const param of fn.signature.parameters) {
        const type = scalarType(param.type);
        if (type)
            scalarLocals.set(param.name.text, type);
    }
    const result = [];
    function scan(parent, inherited, hidden) {
        const scalarLocals = new Map(inherited);
        const hiddenParams = new Set(hidden);
        for (const loop of parent.statements) {
            if (loop instanceof VariableStatement) {
                for (const decl of loop.declarations) {
                    scalarLocals.delete(decl.name.text);
                    if (types.has(decl.name.text))
                        hiddenParams.add(decl.name.text);
                    if (!(decl.flags & 16))
                        continue;
                    const value = decl.initializer;
                    const type = decl.type ? scalarType(decl.type) :
                        value instanceof CallExpression && name(value.expression) === "load" && value.typeArguments?.length === 1
                            ? scalarType(value.typeArguments[0]) : undefined;
                    if (type)
                        scalarLocals.set(decl.name.text, type);
                }
                continue;
            }
            if (loop instanceof BlockStatement)
                scan(loop, scalarLocals, hiddenParams);
            if (loop instanceof IfStatement) {
                if (loop.ifTrue instanceof BlockStatement)
                    scan(loop.ifTrue, scalarLocals, hiddenParams);
                if (loop.ifFalse instanceof BlockStatement)
                    scan(loop.ifFalse, scalarLocals, hiddenParams);
            }
            if (!(loop instanceof ForStatement || loop instanceof WhileStatement))
                continue;
            const indexed = wordFor(loop);
            let blocks, cursor, offset;
            let statements;
            if (indexed) {
                ({ blocks, statements } = indexed);
                if (blocks === indexed.i)
                    continue;
                const decl = constant(statements[0]);
                if (decl?.initializer && wordMapOffset(decl.initializer, indexed.i)) {
                    if ((decl.type && !simpleType(decl.type, "usize")) || decl.name.text === indexed.i ||
                        decl.name.text === blocks)
                        continue;
                    offset = decl.name.text;
                    statements = statements.slice(1);
                }
            }
            else {
                if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement) ||
                    !(loop.condition instanceof UnaryPostfixExpression) || loop.condition.operator !== 88)
                    continue;
                blocks = name(loop.condition.operand);
                const last = loop.body.statements.at(-1);
                const step = last instanceof ExpressionStatement ? last.expression : undefined;
                if (!(step instanceof BinaryExpression) || step.operator !== 102 ||
                    !(step.right instanceof IntegerLiteralExpression) || i64_to_f64(step.right.value) !== 16)
                    continue;
                cursor = name(step.left);
                if (!cursor)
                    continue;
                statements = loop.body.statements.slice(0, -1);
            }
            if (!blocks || hiddenParams.has(blocks) || !simpleType(types.get(blocks), "u32"))
                continue;
            const update = assignment(statements.at(-1));
            if (!update)
                continue;
            const accumulator = name(update.left);
            const type = accumulator && scalarLocals.get(accumulator);
            if (!accumulator || accumulator === blocks || accumulator === indexed?.i || accumulator === offset || !type)
                continue;
            function source(load) {
                const ptr = unparenthesized(load.args[0]);
                if (!indexed)
                    return name(ptr) === cursor ? cursor : undefined;
                if (!(ptr instanceof BinaryExpression) || ptr.operator !== 81)
                    return;
                const left = unparenthesized(ptr.left), right = unparenthesized(ptr.right);
                const position = (expr) => offset === undefined ?
                    wordMapOffset(expr, indexed.i) : name(expr) === offset;
                const base = position(right) ? name(left) : position(left) ? name(right) : undefined;
                return base !== indexed.i && base !== offset ? base : undefined;
            }
            let shape;
            let src;
            const value = update.right;
            const helperName = value instanceof CallExpression ? name(value.expression) : undefined;
            const helper = helperName && !shadowed.has(helperName) ? helpers.get(helperName) : undefined;
            if (helper && value instanceof CallExpression && helper.type === type && !value.typeArguments?.length &&
                value.args.length === 2 && name(value.args[1 - helper.vectorParam]) === accumulator &&
                statements.length === 1) {
                const load = ordinaryLoad(value.args[helper.vectorParam]);
                if (load && (src = source(load)))
                    shape = helper;
            }
            else {
                const decl = constant(statements[0]);
                const load = decl?.initializer && ordinaryLoad(decl.initializer);
                if (decl && (!decl.type || simpleType(decl.type, "v128")) &&
                    load && (src = source(load)) && statements.length >= 2 && statements.length <= 24)
                    shape = matchTree(statements.slice(1, -1), value, decl.name.text, accumulator, type, injected);
            }
            if (!shape || !src || hiddenParams.has(src) || !simpleType(types.get(src), "usize"))
                continue;
            const generated = prefix + "Extrema" + definitions.length;
            definitions.push(helperBody(prefix, generated, shape, mode));
            if (!(loop instanceof WhileStatement)) {
                const direct = mode === "direct" || mode === "direct32";
                const fallback = direct ? "ASC_FEATURE_THREADS" : `ASC_FEATURE_THREADS || sizeof<usize>() != 4 ||
          ${blocks} < 8 || u64(${src}) + (u64(${blocks}) << 4) > u64(memory.size()) << 16`;
                const setup = statement(`if (${fallback}) {} else if (${blocks} != 0)
          ${accumulator} = ${generated}(${src}, ${blocks}, ${accumulator});`);
                setup.ifTrue = loop;
                result.push({ loop, parent, replace: true, setup });
                continue;
            }
            const run = `
          ${accumulator} = ${generated}(${src}, ${blocks}, ${accumulator});
          ${src} += usize(${blocks}) << 4;
      `;
            if (mode === "direct" || mode === "direct32") {
                const fast = statement(`{ if (${blocks} != 0) { ${run} } ${blocks} = u32.MAX_VALUE; }`);
                const threads = Node.createIdentifierExpression("ASC_FEATURE_THREADS", loop.range);
                result.push({ loop, parent, replace: true, setup: Node.createIfStatement(threads, loop, fast, loop.range) });
            }
            else {
                result.push({ loop, parent, setup: statement(`
          if (!ASC_FEATURE_THREADS && sizeof<usize>() == 4 && ${blocks} >= 8 &&
              u64(${src}) + (u64(${blocks}) << 4) <= u64(memory.size()) << 16) {
            ${run}
            ${blocks} = 0;
          }
        `) });
            }
        }
    }
    scan(fn.body, scalarLocals, new Set());
    return result;
}
