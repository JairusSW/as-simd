import { ASTBuilder, BlockStatement, BreakStatement, CallExpression, DeclarationStatement, DecoratorKind, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement, ParenthesizedExpression, PropertyAccessExpression, Source, Tokenizer, VariableStatement, WhileStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
const intrinsics = new Set(["load", "store", "i8x16", "i16x8", "v128", "usize", "i8", "u8", "i16", "u16", "u64", "memory"]);
const reserved = (name) => intrinsics.has(name) || name.startsWith("__asSimdCopy");
const key = (expr) => ASTBuilder.build(expr).replace(/\s+/g, "");
function unwrap(expr) {
    return expr instanceof ParenthesizedExpression ? unwrap(expr.expression) : expr;
}
function name(expr) {
    expr = unwrap(expr);
    return expr instanceof IdentifierExpression ? expr.text : undefined;
}
function call(expr, worker) {
    expr = unwrap(expr);
    if (!(expr instanceof CallExpression) || expr.typeArguments?.length)
        return;
    const callee = expr.expression;
    if (!(callee instanceof PropertyAccessExpression))
        return;
    if (worker && `${name(callee.expression)}.${callee.property.text}` !== worker)
        return;
    return expr;
}
function literal(expr) {
    const text = key(unwrap(expr));
    const match = /^(?:([iu](?:8|16))\((-?\d+)\)|<([iu](?:8|16))>(-?\d+)|(-?\d+))$/.exec(text);
    if (!match)
        return;
    const value = Number(match[2] ?? match[4] ?? match[5]);
    if (!Number.isSafeInteger(value))
        return;
    const cast = match[1] ?? match[3];
    return cast ? value & (cast.endsWith("8") ? 255 : 65535) : value;
}
function splat(expr, bits) {
    const fill = call(expr, `i${bits}x${128 / bits}.splat`);
    if (fill?.args.length !== 1)
        return;
    const value = literal(fill.args[0]);
    return value === undefined ? undefined : value & ((1 << bits) - 1);
}
function declarations(source) {
    return source.statements.flatMap(stmt => {
        if (stmt instanceof VariableStatement)
            return stmt.declarations;
        if (stmt instanceof DeclarationStatement)
            return [stmt];
        return stmt instanceof ImportStatement ? stmt.declarations ?? [] : [];
    });
}
function match(loop, pointers, constants) {
    if (!(loop.body instanceof BlockStatement))
        return;
    const statements = loop.body.statements.filter(stmt => !/^;?$/.test(ASTBuilder.build(stmt).trim()));
    const local = new Map();
    let i = 0;
    for (; i < statements.length; i++) {
        const stmt = statements[i];
        if (!(stmt instanceof VariableStatement) || stmt.declarations.length !== 1)
            break;
        const [decl] = stmt.declarations;
        const id = decl.name.text;
        if (decl.flags !== 8 || decl.decorators?.length ||
            !decl.initializer || (decl.type && !simpleType(decl.type, "v128")) ||
            reserved(id) || pointers.has(id) || constants.has(id) || local.has(id) ||
            !/^[A-Za-z_$][\w$]*$/.test(id))
            return;
        local.set(id, decl.initializer);
    }
    if (local.size < 3 || local.size > 8 || statements.length - i !== 5)
        return;
    const ordered = [...local];
    const [[first, firstValue], [second, secondValue], [packed, packedValue]] = ordered;
    const start = /^load<v128>\(([A-Za-z_$][\w$]*)(?:,0)?\)$/.exec(key(firstValue));
    if (!start || !pointers.has(start[1]))
        return;
    const src = start[1];
    if (key(secondValue) !== `load<v128>(${src},16)` ||
        key(packedValue) !== `i8x16.narrow_i16x8_s(${first},${second})`)
        return;
    const branch = statements[i];
    if (!(branch instanceof IfStatement) || branch.ifFalse)
        return;
    const stop = branch.ifTrue instanceof BlockStatement && branch.ifTrue.statements.length === 1
        ? branch.ifTrue.statements[0] : branch.ifTrue;
    if (!(stop instanceof BreakStatement) || stop.label)
        return;
    const any = call(branch.condition, "v128.any_true");
    if (any?.args.length !== 1)
        return;
    const seen = new Set([first, second, packed]);
    const terms = [];
    function gather(expr, before, depth) {
        if (depth > 16)
            return false;
        const id = name(expr);
        if (id && local.has(id)) {
            const index = ordered.findIndex(([binding]) => binding === id);
            if (seen.has(id) || index >= before)
                return false;
            seen.add(id);
            return gather(ordered[index][1], index, depth + 1);
        }
        const term = call(expr);
        if (!term)
            return false;
        if (call(term, "v128.or"))
            return term.args.length === 2 && term.args.every(arg => gather(arg, before, depth + 1));
        terms.push(term);
        return true;
    }
    if (!gather(any.args[0], local.size, 0) || seen.size !== local.size || (terms.length < 1 || terms.length > 7))
        return;
    const markerOf = (arg, bits) => splat(constants.get(name(arg) ?? "") ?? arg, bits);
    const markers = [];
    const rejects = new Map();
    let threshold;
    let signed = false;
    for (const term of terms) {
        const [left, right] = term.args;
        if (term.args.length !== 2)
            return;
        const op = term.expression;
        const worker = `${name(op.expression)}.${op.property.text}`;
        if (name(left) === packed) {
            const v = markerOf(right, 8);
            if (v === undefined)
                return;
            if (worker === "i8x16.eq" && v < 127)
                markers.push(v);
            else if ((worker === "i8x16.lt_s" || worker === "i8x16.lt_u") && threshold === undefined && v > 0 && v <= 127) {
                threshold = v;
                signed = worker === "i8x16.lt_s";
            }
            else
                return;
            continue;
        }
        const and = call(left, "v128.and");
        if (worker !== "i16x8.eq" || and?.args.length !== 2)
            return;
        const input = name(and.args[0]);
        const mask = markerOf(and.args[1], 16);
        const value = markerOf(right, 16);
        if ((input !== first && input !== second) || rejects.has(input) ||
            mask === undefined || value === undefined || (value & mask) !== value)
            return;
        rejects.set(input, { mask, value });
    }
    const reject = rejects.get(first);
    if (threshold === undefined || markers.length > 4 ||
        (rejects.size && (!reject || reject.mask !== rejects.get(second)?.mask || reject.value !== rejects.get(second)?.value)))
        return;
    const print = (index) => ASTBuilder.build(statements[index]).replace(/\s+/g, "").replace(/;$/, "");
    const store = /^store<v128>\(([A-Za-z_$][\w$]*),/.exec(print(i + 1));
    const dst = store?.[1];
    if (!dst || dst === src || !pointers.has(dst))
        return;
    const put = print(i + 1);
    if ((put !== `store<v128>(${dst},${first})` && put !== `store<v128>(${dst},${first},0)`) ||
        print(i + 2) !== `store<v128>(${dst},${second},16)` ||
        print(i + 3) !== `${src}+=32` || print(i + 4) !== `${dst}+=32`)
        return;
    return { loop, src, dst, markers: markers.sort((a, b) => a - b), threshold, signed, reject };
}
export function* cleanCopyRuns(parser) {
    const candidates = parser.sources.filter(source => source.text.includes("narrow_i16x8_s") && source.text.includes("store"));
    if (!candidates.length || parser.sources.some(source => declarations(source).some(binding => reserved(binding.name.text) && binding.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global))))
        return;
    for (const owner of candidates) {
        const bindings = declarations(owner);
        if (bindings.some(binding => reserved(binding.name.text)) || owner.statements.some(stmt => stmt instanceof ImportStatement && stmt.namespaceName && reserved(stmt.namespaceName.text)))
            continue;
        const constants = new Map();
        for (const stmt of owner.statements) {
            if (!(stmt instanceof VariableStatement))
                continue;
            for (const decl of stmt.declarations) {
                if (decl.flags !== 8 || !decl.initializer ||
                    decl.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Lazy || decorator.args?.length) ||
                    (decl.type && !simpleType(decl.type, "v128")))
                    continue;
                if (splat(decl.initializer, 8) !== undefined || splat(decl.initializer, 16) !== undefined) {
                    constants.set(decl.name.text, decl.initializer);
                }
            }
        }
        for (const fn of owner.statements) {
            if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement) || fn.typeParameters?.length ||
                fn.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Inline || decorator.args?.length))
                continue;
            const pointers = new Set(fn.signature.parameters.filter(param => simpleType(param.type, "usize"))
                .map(param => param.name.text));
            if (pointers.size < 2)
                continue;
            let shadowed = fn.signature.parameters.some(param => reserved(param.name.text) || constants.has(param.name.text));
            walk(fn.body, node => {
                if (node instanceof DeclarationStatement &&
                    (reserved(node.name.text) || pointers.has(node.name.text) || constants.has(node.name.text)))
                    shadowed = true;
            });
            if (shadowed)
                continue;
            for (const stmt of fn.body.statements) {
                if (!(stmt instanceof WhileStatement))
                    continue;
                const plan = match(stmt, pointers, constants);
                if (plan)
                    yield { owner, body: fn.body, plan, bound: stableBound(plan, pointers, fn.body) };
            }
        }
    }
}
function stableBound(plan, pointers, parent) {
    const condition = key(unwrap(plan.loop.condition));
    const prefix = plan.src + "<=";
    if (!condition.startsWith(prefix))
        return;
    const bound = condition.slice(prefix.length);
    if (!/^[A-Za-z_$][\w$]*$/.test(bound) || bound === plan.src || bound === plan.dst)
        return;
    if (pointers.has(bound))
        return bound;
    for (const statement of parent.statements) {
        if (statement === plan.loop)
            break;
        if (!(statement instanceof VariableStatement) || statement.declarations.length !== 1)
            continue;
        const [binding] = statement.declarations;
        if (binding.name.text !== bound || binding.flags !== 8 || binding.decorators?.length ||
            !binding.initializer || (binding.type && !simpleType(binding.type, "usize")))
            continue;
        const limit = /^([A-Za-z_$][\w$]*)-32$/.exec(key(binding.initializer));
        if (limit && pointers.has(limit[1]))
            return bound;
    }
    return undefined;
}
export function scheduleBoundedCopies(parser, schedule) {
    const candidates = [...cleanCopyRuns(parser)];
    let changed = false;
    for (const { owner, body, plan, bound } of candidates) {
        if (bound)
            changed = lowerCleanCopy(parser, owner, plan, body, bound, schedule) || changed;
    }
    return changed;
}
const repeat = (lane) => `0x${(lane & 65535).toString(16).padStart(4, "0").repeat(4)}`;
const top = repeat(0x8000);
export function lowerCleanCopy(parser, owner, plan, parent, bound, schedule) {
    const { loop, markers, threshold, signed, reject, src, dst } = plan;
    const words = Array.from({ length: 4 }, (_, i) => "__asSimdCopy" + i);
    const isZero = (value) => `( (${value}) - 0x0001000100010001 ) & ~(${value})`;
    const events = (word) => [
        `~((${word} | ${top}) - ${repeat(threshold)})${signed ? "" : ` & ~${word}`}`,
        ...markers.map(marker => isZero(`${word} ^ ${repeat(marker)}`)),
        ...(signed ? [word] : []),
        ...(reject ? [isZero(`(${word} & ${repeat(reject.mask)}) ^ ${repeat(reject.value)}`)] : []),
    ].map(term => `(${term})`).join(" | ");
    const readAndCheck = (cursor) => `
    ${words.map((word, i) => `const ${word} = load<u64>(${cursor}, ${8 * i});`).join("\n")}
    if ((${words.map(word => `(${events(word)})`).join(" | ")}) & ${top}) break;`;
    const fallback = `while (true) {
    ${readAndCheck(src)}
    store<u64>(${dst}, ${words[1]}, 8);
    store<u64>(${dst}, ${words[0]});
    store<u64>(${dst}, ${words[3]}, 24);
    store<u64>(${dst}, ${words[2]}, 16);
    ${src} += 32;
    ${dst} += 32;
  }`;
    const scan = (last) => `
      let __asSimdCopyCursor = ${src};
      while (__asSimdCopyCursor <= ${last}) {
        ${readAndCheck("__asSimdCopyCursor")}
        __asSimdCopyCursor += 32;
      }
      const __asSimdCopyPrefix = __asSimdCopyCursor - ${src};
      if (__asSimdCopyPrefix) {
        memory.copy(${dst}, ${src}, __asSimdCopyPrefix);
        ${src} = __asSimdCopyCursor;
        ${dst} += __asSimdCopyPrefix;
      }
  `;
    const lookahead = !bound ? "" : schedule === "tiled" ? `
      while (${src} <= ${bound}) {
        const __asSimdCopyLast = ${bound} - ${src} > 65504 ? ${src} + 65504 : ${bound};
        ${scan("__asSimdCopyLast")}
        if (__asSimdCopyCursor <= __asSimdCopyLast) break;
      }
  ` : scan(bound);
    const bulk = !bound ? "" : `{
    const __asSimdCopyLimit = <u64>memory.size() << 16;
    const __asSimdCopyLength = ((<u64>${bound} - <u64>${src}) & ~<u64>31) + 32;
    const __asSimdCopyInputEnd = <u64>${src} + __asSimdCopyLength;
    const __asSimdCopyOutputEnd = <u64>${dst} + __asSimdCopyLength;
    if (${src} <= ${bound} && __asSimdCopyLength >= 512 &&
        __asSimdCopyInputEnd <= __asSimdCopyLimit && __asSimdCopyOutputEnd <= __asSimdCopyLimit &&
        __asSimdCopyInputEnd < 0x100000000 && __asSimdCopyOutputEnd < 0x100000000 &&
        (__asSimdCopyInputEnd <= ${dst} || __asSimdCopyOutputEnd <= ${src})) {
      ${lookahead}
    } else {}
  }`;
    const text = `function __asSimdCopy(): void { ${fallback} ${bulk} }`;
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
        const block = parser.parseTopLevelStatement(new Tokenizer(new Source(0, owner.normalizedPath, text)));
        if (!(block instanceof FunctionDeclaration) || !(block.body instanceof BlockStatement))
            return false;
        const lowered = block.body.statements[0];
        if (!(lowered instanceof WhileStatement))
            return false;
        if (bound) {
            const scope = block.body.statements[1];
            const guarded = scope instanceof BlockStatement ? scope.statements.at(-1) : undefined;
            const index = parent.statements.indexOf(loop);
            if (!(guarded instanceof IfStatement) || index < 0)
                return false;
            guarded.ifFalse = loop;
            parent.statements.splice(index, 1, scope);
        }
        loop.body = lowered.body;
        return true;
    }
    finally {
        parser.currentSource = previous;
    }
}
