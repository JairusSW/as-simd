import { BinaryExpression, BlockStatement, CallExpression, ExpressionStatement, FloatLiteralExpression, ForStatement, IdentifierExpression, IntegerLiteralExpression, Node, UnaryPostfixExpression, UnaryPrefixExpression, VariableDeclaration, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
function name(expr) {
    return expr instanceof IdentifierExpression ? expr.text : undefined;
}
function literal(expr, value) {
    return expr instanceof IntegerLiteralExpression && i64_to_f64(expr.value) === value;
}
function oneDeclaration(stmt) {
    return stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
}
function scalarLiteral(expr) {
    if (expr instanceof UnaryPrefixExpression && expr.operator === 82)
        expr = expr.operand;
    return expr instanceof IntegerLiteralExpression || expr instanceof FloatLiteralExpression;
}
function mapLoop(loop, pointers, bounds, stores) {
    if (!(loop instanceof ForStatement) || !(loop.body instanceof BlockStatement) || loop.body.statements.length !== 2)
        return;
    const index = oneDeclaration(loop.initializer);
    if (!index || !simpleType(index.type ?? undefined, "u32") || !literal(index.initializer, 0))
        return;
    const i = index.name.text;
    const { condition, incrementor } = loop;
    if (!(condition instanceof BinaryExpression) || condition.operator !== 72 || name(condition.left) !== i ||
        !((incrementor instanceof UnaryPostfixExpression || incrementor instanceof UnaryPrefixExpression) &&
            incrementor.operator === 87 && name(incrementor.operand) === i))
        return;
    const blocks = name(condition.right);
    if (blocks === undefined || !bounds.has(blocks))
        return;
    const [offset, statement] = loop.body.statements;
    const declaration = oneDeclaration(offset);
    const shift = declaration?.initializer;
    if (!(shift instanceof BinaryExpression) || shift.operator !== 89 || !literal(shift.right, 4) ||
        !(shift.left instanceof CallExpression) || name(shift.left.expression) !== "usize" ||
        shift.left.typeArguments?.length || shift.left.args.length !== 1 || name(shift.left.args[0]) !== i ||
        !(declaration.flags & 8))
        return;
    const pointer = (expr) => {
        if (!(expr instanceof BinaryExpression) || expr.operator !== 81 ||
            name(expr.right) !== declaration.name.text)
            return;
        const p = name(expr.left);
        return p !== undefined && pointers.has(p) ? p : undefined;
    };
    const call = statement instanceof ExpressionStatement ? statement.expression : undefined;
    if (!(call instanceof CallExpression))
        return;
    const store = stores.get(call);
    if (!store)
        return;
    const dst = pointer(call.args[0]);
    if (!dst)
        return;
    const scalars = [];
    const sources = new Map();
    const loadArguments = new Set(store.loads.map(load => load.argument));
    for (let arg = 1; arg < call.args.length; arg++) {
        const expr = call.args[arg];
        if (!loadArguments.has(arg)) {
            if (!scalarLiteral(expr))
                return;
            scalars.push(expr);
            continue;
        }
        const src = pointer(expr);
        if (!src)
            return;
        sources.set(arg, src);
    }
    return { blocks, dst, store, sources, scalars };
}
export function fuseWordMaps(fn, stores, prefix, definitions, parse) {
    if (stores.size < 2 || !(fn.body instanceof BlockStatement))
        return;
    const pointers = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "usize")).map(p => p.name.text));
    const bounds = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "u32")).map(p => p.name.text));
    walk(fn.body, node => {
        if (node instanceof VariableDeclaration) {
            pointers.delete(node.name.text);
            bounds.delete(node.name.text);
        }
    });
    const body = fn.body.statements;
    for (let index = 0; index + 1 < body.length; index++) {
        const first = mapLoop(body[index], pointers, bounds, stores);
        const second = first && mapLoop(body[index + 1], pointers, bounds, stores);
        if (!first || !second || first.blocks !== second.blocks || first.dst === second.dst)
            continue;
        const firstInputs = new Set(first.sources.values());
        const secondInputs = [...second.sources.values()];
        if (!secondInputs.some(src => firstInputs.has(src)))
            continue;
        const inputs = new Set([...firstInputs, ...secondInputs]);
        if (inputs.has(first.dst) || inputs.has(second.dst))
            continue;
        const tag = `${prefix}Map${definitions.length}`;
        const span = `${tag}Span`, limit = `${tag}Limit`, offset = `${tag}Offset`, i = `${tag}Index`;
        const end = (pointer) => `u64(${pointer}) + ${span}`;
        const disjoint = (a, d) => `((${end(a)}) <= u64(${d}) || (${end(d)}) <= u64(${a}))`;
        const checks = [...inputs, first.dst, second.dst].map(pointer => `(${end(pointer)}) <= ${limit}`);
        checks.push(disjoint(first.dst, second.dst));
        const cached = new Map([...inputs].map((src, n) => [src, `${tag}Input${n}`]));
        const loads = [...cached].map(([src, loc]) => `const ${loc}Lo = ${prefix}.low(${src} + ${offset});\nconst ${loc}Hi = ${prefix}.high(${src} + ${offset});`);
        const calls = [];
        const stages = [first, second];
        for (const [stage, map] of stages.entries()) {
            for (const src of inputs)
                checks.push(disjoint(map.dst, src));
            const steps = map.store.steps.slice();
            const params = ["p0: usize"], args = [`${map.dst} + ${offset}`];
            for (const load of map.store.loads) {
                const p = `p${load.argument}`;
                steps[load.step] = `const ${load.word}lo = ${p}Lo; const ${load.word}hi = ${p}Hi; ${prefix}.remember(${load.word}hi);`;
            }
            for (let arg = 1; arg < map.store.types.length; arg++) {
                const p = `p${arg}`, src = map.sources.get(arg);
                if (src === undefined) {
                    params.push(`${p}: ${map.store.types[arg]}`);
                    args.push(`${tag}Scalar`);
                }
                else {
                    params.push(`${p}Lo: u64`, `${p}Hi: u64`);
                    args.push(`${cached.get(src)}Lo`, `${cached.get(src)}Hi`);
                }
            }
            const helper = `${tag}Stage${stage}`;
            definitions.push(`@inline function ${helper}(${params.join(", ")}): void { ${steps.join("\n")} ${map.store.store} }`);
            calls.push(`${helper}(${args.join(", ")});`);
        }
        const wrapper = parse(`{
      const ${span} = u64(${first.blocks}) << 4;
      const ${limit} = u64(memory.size()) << 16;
      if (${checks.join(" && ")}) {
        for (let ${i}: u32 = 0; ${i} < ${first.blocks}; ${i}++) {
          const ${offset} = usize(${i}) << 4;
          ${loads.join("\n")}
          ${calls.join("\n")}
        }
      }
    }`);
        const branch = wrapper.statements[2];
        walk(branch.ifTrue, node => {
            if (!(node instanceof CallExpression))
                return;
            const stage = stages.findIndex((_, index) => name(node.expression) === `${tag}Stage${index}`);
            if (stage < 0)
                return;
            let next = 0;
            node.args = node.args.map(arg => name(arg) === `${tag}Scalar` ? stages[stage].scalars[next++] : arg);
        });
        branch.ifFalse = Node.createBlockStatement(body.slice(index, index + 2), body[index].range);
        body.splice(index, 2, wrapper);
    }
}
