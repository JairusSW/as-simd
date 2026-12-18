import { AssertionExpression, ASTBuilder, BinaryExpression, BlockStatement, BreakStatement, CallExpression, ContinueStatement, DeclarationStatement, DecoratorKind, ExpressionStatement, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement, IntegerLiteralExpression, ParameterNode, ParenthesizedExpression, ReturnStatement, Source, ThrowStatement, Tokenizer, TryStatement, VariableDeclaration, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
const prefix = "__asSimdHexQuartet";
const builtins = new Set(["load", "u16", "u32", "u64", "i32", "bool"]);
const reserved = (name) => builtins.has(name) || name.startsWith(prefix);
const identifier = /^[A-Za-z_$][\w$]*$/;
const plain = (name) => identifier.test(name) && !reserved(name);
export function hexWordBody(checkOnly) {
    return `
  const top: u64 = 0x8000800080008000;
  if (word & top) return -1;
  // A guard bit makes each subtraction independent of neighboring units.
  const raw = word | top;
  const lower = raw | 0x0020002000200020;
  const digits = (raw - 0x0030003000300030) ^ (raw - 0x003a003a003a003a);
  const letters = ((lower - 0x0061006100610061) ^ (lower - 0x0067006700670067)) & top;
  ${checkOnly ? "return ((digits | letters) & top) == top ? 0 : -1;" : `
  if (((digits | letters) & top) != top) return -1;
  const nibbles = (word & 0x000f000f000f000f) + (letters >> 15) * 9;
  // Gather the four nibbles in text order into the highest 16 bits.
  return u16((nibbles * 0x1000010000100001) >> 48);`}
`;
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
function unwrap(node) {
    while (node instanceof ParenthesizedExpression)
        node = node.expression;
    return node;
}
function id(node) {
    const value = unwrap(node);
    return value instanceof IdentifierExpression ? value.text : undefined;
}
function literal(node) {
    const value = unwrap(node);
    if (!(value instanceof IntegerLiteralExpression))
        return;
    const n = Number(i64_to_string(value.value, true));
    return Number.isSafeInteger(n) ? n : undefined;
}
function binary(node, operator) {
    const value = unwrap(node);
    return value instanceof BinaryExpression && value.operator === operator ? value : undefined;
}
function orTerms(expr, maxDepth = 4) {
    const or = maxDepth && binary(expr, 93);
    return or ? [...orTerms(or.left, maxDepth - 1), ...orTerms(or.right, maxDepth - 1)] : [expr];
}
function binding(stmt, type) {
    if (!(stmt instanceof VariableStatement) || stmt.declarations.length !== 1)
        return;
    const [decl] = stmt.declarations;
    if (decl.flags === 8 && plain(decl.name.text) && !decl.decorators?.length &&
        (!decl.type || simpleType(decl.type, type)) && decl.initializer)
        return { name: decl.name.text, value: decl.initializer };
    return;
}
function exact(node, shape) {
    return !!node && ASTBuilder.build(node).replace(/\s+/g, "") === shape.replace(/\s+/g, "");
}
function resolve(owner, name, sources) {
    for (const stmt of owner.statements) {
        if (stmt instanceof FunctionDeclaration && stmt.name.text === name)
            return { fn: stmt, source: owner };
        if (!(stmt instanceof ImportStatement))
            continue;
        const imported = stmt.declarations?.find(decl => decl.name.text === name);
        if (!imported)
            continue;
        const source = sources.get(stmt.internalPath);
        const fn = source?.statements.find(stmt => stmt instanceof FunctionDeclaration &&
            stmt.name.text === imported.foreignName.text && !!(stmt.flags & 2));
        if (source && fn instanceof FunctionDeclaration)
            return { fn, source };
        return;
    }
    return;
}
function shadows(source) {
    return declarations(source).some(decl => reserved(decl.name.text)) ||
        source.statements.some(stmt => stmt instanceof ImportStatement &&
            stmt.namespaceName && reserved(stmt.namespaceName.text));
}
function unaryFunction(resolved, type) {
    const { fn, source } = resolved;
    if (shadows(source) || !(fn.body instanceof BlockStatement) || fn.flags & ~2 ||
        fn.typeParameters?.length || fn.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline || d.args?.length) ||
        !simpleType(fn.signature.returnType ?? undefined, type) || fn.signature.parameters.length !== 1)
        return;
    const [param] = fn.signature.parameters;
    if (!simpleType(param.type, "u16") || param.initializer || !plain(param.name.text))
        return;
    return { arg: param.name.text, statements: fn.body.statements };
}
function digitTest(expr, code) {
    return exact(expr, `<u32>(${code} - 48) <= 9`) || exact(expr, `u32(${code} - 48) <= 9`) ||
        exact(expr, `${code} >= 48 && ${code} <= 57`);
}
function decodesHex(resolved, sources) {
    const unary = unaryFunction(resolved, "i32");
    if (!unary || unary.statements.length !== 3)
        return false;
    const { arg, statements: [digit, fold, result] } = unary;
    const lower = binding(fold, "i32");
    if (!lower || lower.name === arg || !exact(lower.value, `${arg} | 32`) ||
        !(digit instanceof IfStatement) || !(digit.ifTrue instanceof ReturnStatement) || digit.ifFalse ||
        !exact(digit.ifTrue, `return ${arg} - 48`) ||
        !exact(result, `return ${lower.name} >= 97 && ${lower.name} <= 102 ? ${lower.name} - 87 : -1`))
        return false;
    if (digitTest(digit.condition, arg))
        return true;
    const call = unwrap(digit.condition);
    if (!(call instanceof CallExpression) || call.typeArguments?.length || call.args.length !== 1 ||
        id(call.args[0]) !== arg)
        return false;
    const name = id(call.expression);
    if (!name || !plain(name) || name === arg || name === lower.name)
        return false;
    const predicate = resolve(resolved.source, name, sources);
    const tested = predicate && unaryFunction(predicate, "bool");
    const output = tested?.statements[0];
    return !!tested && tested.statements.length === 1 && output instanceof ReturnStatement &&
        !!output.value && digitTest(output.value, tested.arg);
}
function loadQuartet(terms, hex) {
    if (terms.length !== 4)
        return;
    let base = "";
    let offset = 0;
    for (const [i, term] of terms.entries()) {
        const call = unwrap(term);
        if (!(call instanceof CallExpression) || call.typeArguments?.length || call.args.length !== 1)
            return;
        const name = id(call.expression);
        const load = unwrap(call.args[0]);
        if (!name || !(load instanceof CallExpression) || id(load.expression) !== "load" || load.typeArguments?.length !== 1 ||
            !simpleType(load.typeArguments[0], "u16") || load.args.length < 1 || load.args.length > 2)
            return;
        const ptr = id(load.args[0]);
        const at = load.args.length === 1 ? 0 : literal(load.args[1]);
        if (!ptr || !plain(ptr) || at === undefined || at < 0 || at > 0xfffffff9 || !hex(name))
            return;
        if (i === 0) {
            base = ptr;
            offset = at;
        }
        else if (base !== ptr || at !== offset + i * 2)
            return;
    }
    return { base, offset };
}
function exits(stmt) {
    if (stmt instanceof BlockStatement)
        return stmt.statements.length === 1 && exits(stmt.statements[0]);
    return stmt instanceof BreakStatement || stmt instanceof ContinueStatement ||
        stmt instanceof ReturnStatement || stmt instanceof ThrowStatement;
}
function needsDigits(node, names) {
    let used = false;
    walk(node, child => {
        if (child instanceof IdentifierExpression && names.has(child.text))
            used = true;
    });
    return used;
}
function assemblesDigits(expr, digits) {
    const terms = orTerms(expr);
    return terms.length === 4 && terms.every((term, i) => {
        if (i === 3)
            return id(term) === digits[3];
        const shift = binary(term, 89);
        return shift && id(shift.left) === digits[i] && literal(shift.right) === 12 - 4 * i;
    });
}
function decodeSite(block, start, hex) {
    const statements = block.statements;
    const digits = [];
    for (let i = start; i < start + 4; ++i) {
        const local = binding(statements[i], "i32");
        if (!local)
            return;
        digits.push(local);
    }
    const guard = statements[start + 4];
    if (!(guard instanceof IfStatement) || guard.ifFalse || !exits(guard.ifTrue))
        return;
    const negative = binary(guard.condition, 72);
    if (!negative || literal(negative.right) !== 0)
        return;
    const names = new Set(digits.map(digit => digit.name));
    const tested = orTerms(negative.left).map(id);
    if (names.size !== 4 || tested.length !== 4 || new Set(tested).size !== 4 ||
        !tested.every(name => name && names.has(name)))
        return;
    const decoded = statements[start + 5];
    const output = decoded instanceof ExpressionStatement ? binary(decoded.expression, 101) : undefined;
    if (output && (!id(output.left) || names.has(id(output.left))))
        return;
    const value = decoded instanceof ReturnStatement ? unwrap(decoded.value) : unwrap(output?.right);
    const cast = value instanceof AssertionExpression && simpleType(value.toType ?? undefined, "u16") ? value.expression :
        value instanceof CallExpression && id(value.expression) === "u16" && !value.typeArguments?.length &&
            value.args.length === 1 ? value.args[0] : value;
    if (!cast || !assemblesDigits(cast, [...names]))
        return;
    if (statements.slice(0, start).some(stmt => needsDigits(stmt, names)) || needsDigits(guard.ifTrue, names) ||
        statements.slice(start + 6).some(stmt => needsDigits(stmt, names)))
        return;
    const word = loadQuartet(digits.map(digit => digit.value), hex);
    return word && !names.has(word.base) ? { word, negative, decoded, output, cast: value !== cast, value } : undefined;
}
export function fuseHexQuartets(parser, materialize) {
    if (parser.sources.some(source => declarations(source).some(decl => reserved(decl.name.text) &&
        decl.decorators?.some(d => d.decoratorKind === DecoratorKind.Global))))
        return 0;
    const sources = new Map(parser.sources.map(source => [source.internalPath, source]));
    let changed = 0;
    for (const owner of parser.sources) {
        if (shadows(owner) || !owner.text.includes("load"))
            continue;
        const proven = new Map();
        const previous = parser.currentSource;
        parser.currentSource = owner;
        const parse = (text) => parser.parseTopLevelStatement(new Tokenizer(new Source(0, owner.normalizedPath, text)));
        try {
            const helpers = new Map();
            function call(word, check) {
                const name = prefix + (check ? "Check" : "Decode");
                if (!helpers.has(check)) {
                    const helper = parse(`@inline function ${name}(word: u64): i32 {${hexWordBody(check)}}`);
                    if (!(helper instanceof FunctionDeclaration))
                        return;
                    helpers.set(check, helper);
                }
                return `${name}(load<u64>(${word.base}, ${word.offset}))`;
            }
            for (const fn of owner.statements) {
                if (!(fn instanceof FunctionDeclaration) || !fn.body)
                    continue;
                const locals = new Set([...fn.signature.parameters, ...fn.typeParameters ?? []].map(param => param.name.text));
                const blocks = [];
                const tests = [];
                let invalidScope = fn.decorators?.some(d => d.decoratorKind === DecoratorKind.Global) ?? false;
                walk(fn.body, node => {
                    if (node instanceof BlockStatement)
                        blocks.push(node);
                    if (node instanceof BinaryExpression && node.operator === 72 && literal(node.right) === 0)
                        tests.push(node);
                    if (node instanceof VariableDeclaration || node instanceof ParameterNode)
                        locals.add(node.name.text);
                    else if (node instanceof DeclarationStatement || node instanceof TryStatement)
                        invalidScope = true;
                });
                if (invalidScope || [...locals].some(reserved))
                    continue;
                const hex = (name) => {
                    if (!plain(name) || locals.has(name))
                        return false;
                    if (!proven.has(name)) {
                        const resolved = resolve(owner, name, sources);
                        proven.set(name, !!resolved && decodesHex(resolved, sources));
                    }
                    return proven.get(name);
                };
                let index = 0;
                for (const block of blocks) {
                    for (let i = block.statements.length - 6; i >= 0; --i) {
                        const site = decodeSite(block, i, hex);
                        if (site?.output && !materialize)
                            continue;
                        const decode = site && call(site.word, false);
                        if (!site || !decode)
                            continue;
                        const temp = prefix + "Value" + index++;
                        const parsed = parse(`function ${prefix}Local(): void { const ${temp} = ${decode}; }`);
                        if (!(parsed instanceof FunctionDeclaration) || !(parsed.body instanceof BlockStatement))
                            continue;
                        const statement = parsed.body.statements[0];
                        if (!(statement instanceof VariableStatement))
                            continue;
                        const name = statement.declarations[0].name;
                        site.negative.left = name;
                        if (site.cast && site.value instanceof AssertionExpression)
                            site.value.expression = name;
                        else if (site.cast && site.value instanceof CallExpression)
                            site.value.args[0] = name;
                        else if (site.decoded instanceof ReturnStatement)
                            site.decoded.value = name;
                        else if (site.output)
                            site.output.right = name;
                        block.statements.splice(i, 4, statement);
                        changed++;
                    }
                }
                for (const test of tests) {
                    const word = loadQuartet(orTerms(test.left), hex);
                    const check = word && call(word, true);
                    if (!check)
                        continue;
                    const parsed = parse(`function ${prefix}Test(): i32 { return ${check}; }`);
                    const result = parsed instanceof FunctionDeclaration && parsed.body instanceof BlockStatement && parsed.body.statements[0];
                    if (!(result instanceof ReturnStatement) || !result.value)
                        continue;
                    test.left = result.value;
                    changed++;
                }
            }
            owner.statements.push(...helpers.values());
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return changed;
}
