import { BinaryExpression, BlockStatement, CallExpression, ExpressionStatement, FloatLiteralExpression, ForStatement, IdentifierExpression, IntegerLiteralExpression, Node, UnaryPostfixExpression, UnaryPrefixExpression, VariableDeclaration, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
import { simdTarget } from "./target.js";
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
export function wordMapOffset(expr, index) {
    if (!(expr instanceof BinaryExpression) || expr.operator !== 89 || !literal(expr.right, 4))
        return false;
    const cast = expr.left;
    if (!(cast instanceof CallExpression) || name(cast.expression) !== "usize" ||
        cast.typeArguments?.length || cast.args.length !== 1)
        return false;
    const cursor = name(cast.args[0]);
    return cursor !== undefined && (index === undefined || cursor === index);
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
    if (!declaration || !(declaration.flags & 8) || !wordMapOffset(declaration.initializer, i))
        return;
    const pointer = (expr) => {
        if (!(expr instanceof BinaryExpression) || expr.operator !== 81)
            return;
        const left = name(expr.left), right = name(expr.right);
        const p = right === declaration.name.text ? left : left === declaration.name.text ? right : undefined;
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
    const engine = process.env["AS_SIMD_ENGINE"];
    const avoidLongSaturation = process.env["AS_SIMD_WORD_MAP_FUSION"] === undefined && simdTarget() === "arm64" &&
        (engine === "v8" || engine === "jsc");
    walk(fn.body, node => {
        if (node instanceof VariableDeclaration) {
            pointers.delete(node.name.text);
            bounds.delete(node.name.text);
        }
    });
    const body = fn.body.statements;
    for (let index = 0; index + 1 < body.length; index++) {
        const first = mapLoop(body[index], pointers, bounds, stores);
        if (!first)
            continue;
        const inputs = new Set(first.sources.values());
        const stages = [first];
        const outputs = new Set([first.dst]);
        const forwarded = new Set();
        for (let i = index + 1; i < body.length && stages.length < 4; i++) {
            const next = mapLoop(body[i], pointers, bounds, stores);
            if (!next || next.blocks !== first.blocks || (inputs.has(next.dst) && !outputs.has(next.dst)))
                break;
            const sources = [...next.sources.values()];
            if (!sources.some(src => inputs.has(src) || outputs.has(src)))
                break;
            for (const src of sources) {
                if (outputs.has(src))
                    forwarded.add(src);
                else
                    inputs.add(src);
            }
            outputs.add(next.dst);
            stages.push(next);
        }
        if (stages.length < 2)
            continue;
        if (avoidLongSaturation && stages.length === 4 && outputs.size < stages.length &&
            stages.some(map => map.store.signedSaturation)) {
            index += stages.length - 1;
            continue;
        }
        const tag = `${prefix}Map${definitions.length}`;
        const span = `${tag}Span`, limit = `${tag}Limit`, offset = `${tag}Offset`, i = `${tag}Index`;
        const end = (pointer) => `u64(${pointer}) + ${span}`;
        const disjoint = (a, d) => `((${end(a)}) <= u64(${d}) || (${end(d)}) <= u64(${a}))`;
        const destinations = [...outputs];
        const checks = [...new Set([...inputs, ...destinations])].map(pointer => `(${end(pointer)}) <= ${limit}`);
        destinations.forEach((dst, i) => {
            for (const previous of destinations.slice(0, i))
                checks.push(disjoint(previous, dst));
        });
        const cached = new Map([...inputs].map((src, n) => [src, `${tag}Input${n}`]));
        const externalLoads = new Map([...cached].map(([src, loc]) => [src,
            `const ${loc}Lo = ${prefix}.low(${src} + ${offset});\nconst ${loc}Hi = ${prefix}.high(${src} + ${offset});`]));
        const deferLoads = stages.length > 2 || forwarded.size > 0;
        const loads = deferLoads ? [] : [...externalLoads.values()];
        const produced = new Map([...forwarded].map((dst, n) => [dst, `${tag}Result${n}`]));
        const results = [...produced.values()].map(loc => `let ${loc}Lo: u64 = 0; let ${loc}Hi: u64 = 0;`);
        const firstWrite = new Map();
        const lastInputRead = new Map();
        for (const [stage, map] of stages.entries()) {
            for (const src of map.sources.values())
                if (!firstWrite.has(src))
                    lastInputRead.set(src, stage);
            if (!firstWrite.has(map.dst))
                firstWrite.set(map.dst, stage);
        }
        const lastWrite = new Map(stages.map(({ dst }, stage) => [dst, stage]));
        const calls = [];
        for (const dst of destinations) {
            for (const src of inputs) {
                if (dst === src)
                    continue;
                const separate = disjoint(dst, src);
                checks.push(lastInputRead.get(src) <= firstWrite.get(dst)
                    ? `(${dst} == ${src} || ${separate})` : separate);
            }
        }
        for (const [stage, map] of stages.entries()) {
            if (deferLoads) {
                for (const src of map.sources.values()) {
                    const load = externalLoads.get(src);
                    if (load)
                        calls.push(load);
                    externalLoads.delete(src);
                }
            }
            const steps = map.store.steps.slice();
            const params = ["p0: usize"], args = [`${map.dst} + ${offset}`];
            const scalar = `${tag}Scalar${stage}`;
            for (const load of map.store.loads) {
                const p = `p${load.argument}`;
                steps[load.step] = `const ${load.word}lo = ${p}Lo; const ${load.word}hi = ${p}Hi; ${prefix}.remember(${load.word}hi);`;
            }
            for (let arg = 1; arg < map.store.types.length; arg++) {
                const p = `p${arg}`, src = map.sources.get(arg);
                if (src === undefined) {
                    params.push(`${p}: ${map.store.types[arg]}`);
                    args.push(scalar);
                }
                else {
                    const write = firstWrite.get(src);
                    const loc = write !== undefined && write < stage ? produced.get(src) : cached.get(src);
                    params.push(`${p}Lo: u64`, `${p}Hi: u64`);
                    args.push(`${loc}Lo`, `${loc}Hi`);
                }
            }
            const helper = `${tag}Stage${stage}`;
            const result = produced.get(map.dst);
            const work = `${steps.join("\n")} ${lastWrite.get(map.dst) === stage ? map.store.store : ""}`;
            if (result) {
                const address = `${helper}Address`;
                const bindings = params.map((param, i) => `const ${param} = ${i === 0 ? address : args[i]};`);
                calls.push(`const ${address} = ${args[0]};
        {
          ${bindings.join("\n")}
          ${work}
          ${result}Lo = ${map.store.result}lo; ${result}Hi = ${map.store.result}hi;
        }`);
            }
            else {
                definitions.push(`@inline function ${helper}(${params.join(", ")}): void { ${work} }`);
                calls.push(`${helper}(${args.join(", ")});`);
            }
        }
        const wrapper = parse(`{
      const ${span} = u64(${first.blocks}) << 4;
      const ${limit} = u64(memory.size()) << 16;
      if (${checks.join(" && ")}) {
        for (let ${i}: u32 = 0; ${i} < ${first.blocks}; ${i}++) {
          const ${offset} = usize(${i}) << 4;
          ${loads.join("\n")}
          ${results.join("\n")}
          ${calls.join("\n")}
        }
      }
    }`);
        const branch = wrapper.statements[2];
        const pending = new Map(stages.map((stage, i) => [`${tag}Scalar${i}`, stage.scalars.slice()]));
        walk(branch.ifTrue, node => {
            if (node instanceof CallExpression) {
                node.args = node.args.map(arg => pending.get(name(arg) ?? "")?.shift() ?? arg);
            }
            else if (node instanceof VariableDeclaration) {
                const literal = pending.get(name(node.initializer) ?? "")?.shift();
                if (literal)
                    node.initializer = literal;
            }
        });
        branch.ifFalse = Node.createBlockStatement(body.slice(index, index + stages.length), body[index].range);
        body.splice(index, stages.length, wrapper);
    }
}
