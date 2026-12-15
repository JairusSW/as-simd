import { ASTBuilder, BinaryExpression, BlockStatement, CallExpression, DeclarationStatement, DecoratorKind, ExpressionStatement, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement, IntegerLiteralExpression, Node, ParenthesizedExpression, PropertyAccessExpression, ReturnStatement, TernaryExpression, UnaryPrefixExpression, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
function visibleIntegerAliases(source, aliases) {
    const constants = new Map([...aliases ?? []].filter(([, value]) => /^-?\d+$/.test(value)));
    if (!constants.size)
        return constants;
    for (const stmt of source.statements) {
        if (stmt instanceof DeclarationStatement)
            constants.delete(stmt.name.text);
        if (stmt instanceof VariableStatement)
            for (const decl of stmt.declarations)
                constants.delete(decl.name.text);
        if (stmt instanceof ImportStatement) {
            if (stmt.namespaceName)
                constants.delete(stmt.namespaceName.text);
            for (const decl of stmt.declarations ?? [])
                constants.delete(decl.name.text);
        }
    }
    return constants;
}
export function wordEqualityHelpers(source, equality, aliases) {
    const helpers = new Map();
    const constants = visibleIntegerAliases(source, aliases);
    for (const fn of source.statements) {
        if (!(fn instanceof FunctionDeclaration) || fn.flags & (2 | 4) ||
            fn.typeParameters?.length || fn.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline) ||
            !(fn.body instanceof BlockStatement) || !simpleType(fn.signature.returnType, "bool"))
            continue;
        const params = fn.signature.parameters;
        if (params.length < 2 || params.length > 4 || params.some((p, index) => p.parameterKind !== 0 || p.initializer ||
            !(index < 2 ? simpleType(p.type, "v128") : ["i32", "u32", "bool"].some(type => simpleType(p.type, type)))))
            continue;
        const vectors = new Set(params.slice(0, 2).map(p => p.name.text));
        const selectors = new Set(params.slice(2).map(p => p.name.text));
        const pure = (expr) => {
            if (expr instanceof ParenthesizedExpression)
                return pure(expr.expression);
            if (expr instanceof IntegerLiteralExpression)
                return true;
            if (expr instanceof IdentifierExpression)
                return selectors.has(expr.text) || (!vectors.has(expr.text) && constants.has(expr.text));
            return expr instanceof BinaryExpression && (expr.operator === 76 ||
                expr.operator === 77) && pure(expr.left) && pure(expr.right);
        };
        function returnedBits(stmt) {
            if (stmt instanceof BlockStatement)
                return stmt.statements.length === 1 ? returnedBits(stmt.statements[0]) : undefined;
            if (!(stmt instanceof ReturnStatement) || !stmt.value)
                return;
            const test = equality(stmt.value);
            const pair = test?.operands;
            if (pair && pair[0] instanceof IdentifierExpression && pair[1] instanceof IdentifierExpression &&
                pair[0].text !== pair[1].text && vectors.has(pair[0].text) && vectors.has(pair[1].text))
                return test?.bits;
            return undefined;
        }
        const statements = fn.body.statements;
        const last = statements.at(-1);
        const fallback = last && returnedBits(last);
        if (fallback === undefined)
            continue;
        const arms = [];
        if (!statements.slice(0, -1).every(stmt => {
            if (!(stmt instanceof IfStatement) || stmt.ifFalse || !pure(stmt.condition))
                return false;
            const bits = returnedBits(stmt.ifTrue);
            if (bits === undefined)
                return false;
            arms.push({ condition: stmt.condition, bits });
            return true;
        }))
            continue;
        if (arms.every(arm => arm.bits === fallback)) {
            helpers.set(fn.name.text, { arity: params.length, bits: fallback });
            continue;
        }
        const literal = (bits) => `u64(0x${BigInt.asUintN(64, bits).toString(16)})`;
        const scalarParams = params.slice(2);
        const types = scalarParams.map(param => ["i32", "u32", "bool"].find(type => simpleType(param.type, type)));
        helpers.set(fn.name.text, { arity: params.length, selector: {
                parameters: scalarParams.map((param, index) => `${param.name.text}: ${types[index]}`),
                types,
                body: [...arms.map(({ condition, bits }) => `if (${ASTBuilder.build(condition)}) return ${literal(bits)};`),
                    `return ${literal(fallback)};`].join("\n"),
            } });
    }
    return helpers;
}
function snapshot(expr, constant) {
    if (expr instanceof TernaryExpression) {
        const flag = constant?.(expr.condition);
        if (flag !== undefined)
            return snapshot(flag ? expr.ifThen : expr.ifElse, constant);
    }
    if (expr instanceof CallExpression)
        return Node.createCallExpression(snapshot(expr.expression, constant), expr.typeArguments, expr.args.map(arg => snapshot(arg, constant)), expr.range);
    if (expr instanceof PropertyAccessExpression)
        return Node.createPropertyAccessExpression(snapshot(expr.expression, constant), expr.property, expr.range);
    if (expr instanceof IdentifierExpression)
        return Node.createIdentifierExpression(expr.text, expr.range);
    return expr;
}
function constantBranches(fn, body, aliases) {
    const shadowed = new Set(fn.signature.parameters.map(p => p.name.text));
    walk(body, node => {
        if (node instanceof DeclarationStatement)
            shadowed.add(node.name.text);
    });
    const withinI32 = (value) => Number.isInteger(value) && value >= -0x80000000 &&
        value <= 0x7fffffff ? value : undefined;
    function evaluate(expr) {
        if (expr instanceof ParenthesizedExpression)
            return evaluate(expr.expression);
        if (expr instanceof IdentifierExpression && !shadowed.has(expr.text))
            return withinI32(Number(aliases.get(expr.text)));
        if (expr instanceof IntegerLiteralExpression) {
            const value = i64_to_f64(expr.value);
            return value >= 0 ? withinI32(value) : undefined;
        }
        if (expr instanceof UnaryPrefixExpression && expr.operator === 82 &&
            expr.operand instanceof IntegerLiteralExpression) {
            const value = i64_to_f64(expr.operand.value);
            return value >= 0 ? withinI32(-value) : undefined;
        }
        if (!(expr instanceof BinaryExpression))
            return;
        const equality = expr.operator === 76 || expr.operator === 78;
        const inequality = expr.operator === 77 || expr.operator === 79;
        if (!equality && !inequality)
            return;
        const left = evaluate(expr.left), right = evaluate(expr.right);
        if (left !== undefined && right !== undefined)
            return Number(equality ? left === right : left !== right);
        return undefined;
    }
    return evaluate;
}
export function wordHelpers(source, resultTypes, aliases) {
    const helpers = new Map();
    const constants = visibleIntegerAliases(source, aliases);
    for (const candidate of source.statements) {
        if (!(candidate instanceof FunctionDeclaration) ||
            candidate.flags & (2 | 4) ||
            candidate.typeParameters?.length ||
            candidate.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline) ||
            !(candidate.body instanceof BlockStatement))
            continue;
        const returnType = resultTypes.find(type => simpleType(candidate.signature.returnType, type));
        if (!returnType)
            continue;
        const params = candidate.signature.parameters;
        if (!params.length || params.length > 4 ||
            params.some(p => p.parameterKind !== 0 ||
                !simpleType(p.type, "v128") || p.initializer))
            continue;
        const body = candidate.body;
        const constant = constants.size ? constantBranches(candidate, body, constants) : undefined;
        const statements = [];
        for (const stmt of body.statements) {
            if (constant && stmt instanceof IfStatement && !stmt.ifFalse) {
                const arm = stmt.ifTrue instanceof BlockStatement
                    ? (stmt.ifTrue.statements.length === 1 ? stmt.ifTrue.statements[0] : undefined)
                    : stmt.ifTrue;
                if (arm instanceof ReturnStatement && arm.value) {
                    const flag = constant(stmt.condition);
                    if (flag === 0)
                        continue;
                    if (flag !== undefined) {
                        statements.push(arm);
                        break;
                    }
                }
            }
            statements.push(stmt);
        }
        const ret = statements.at(-1);
        if (!(ret instanceof ReturnStatement) || !ret.value)
            continue;
        const names = new Map(params.map(p => [p.name.text, true]));
        const writes = [];
        const accepted = statements.slice(0, -1).every(stmt => {
            if (stmt instanceof VariableStatement) {
                for (const decl of stmt.declarations) {
                    if (!decl.initializer || names.has(decl.name.text) ||
                        (decl.type && !simpleType(decl.type, "v128")) ||
                        !(decl.flags & (8 | 16)))
                        return false;
                    names.set(decl.name.text, !!(decl.flags & 16));
                    writes.push({ name: decl.name.text, value: snapshot(decl.initializer, constant) });
                }
                return true;
            }
            const expr = stmt instanceof ExpressionStatement && stmt.expression;
            if (!(expr instanceof BinaryExpression) || expr.operator !== 101 ||
                !(expr.left instanceof IdentifierExpression) || !names.get(expr.left.text))
                return false;
            writes.push({ name: expr.left.text, value: snapshot(expr.right, constant) });
            return true;
        });
        if (accepted && writes.length <= 8) {
            helpers.set(candidate.name.text, {
                params: params.map(p => p.name.text),
                writes,
                result: snapshot(ret.value, constant),
                returnType,
            });
        }
    }
    return helpers;
}
