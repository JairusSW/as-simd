import { BinaryExpression, BlockStatement, CallExpression, DeclarationStatement, DecoratorKind, ExpressionStatement, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement, IntegerLiteralExpression, Node, ParenthesizedExpression, PropertyAccessExpression, ReturnStatement, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";
export function wordEqualityHelpers(source, operands, aliases) {
    const helpers = new Map();
    const constants = new Set([...aliases ?? []].filter(([, value]) => /^-?\d+$/.test(value)).map(([name]) => name));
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
        function returnsEqual(stmt) {
            if (stmt instanceof BlockStatement)
                return stmt.statements.length === 1 && returnsEqual(stmt.statements[0]);
            if (!(stmt instanceof ReturnStatement) || !stmt.value)
                return false;
            const pair = operands(stmt.value);
            return !!pair && pair[0] instanceof IdentifierExpression && pair[1] instanceof IdentifierExpression &&
                pair[0].text !== pair[1].text && vectors.has(pair[0].text) && vectors.has(pair[1].text);
        }
        const statements = fn.body.statements;
        const last = statements.at(-1);
        if (last && returnsEqual(last) && statements.slice(0, -1).every(stmt => stmt instanceof IfStatement && !stmt.ifFalse && pure(stmt.condition) && returnsEqual(stmt.ifTrue)))
            helpers.set(fn.name.text, params.length);
    }
    return helpers;
}
function snapshot(expr) {
    if (expr instanceof CallExpression)
        return Node.createCallExpression(snapshot(expr.expression), expr.typeArguments, expr.args.map(snapshot), expr.range);
    if (expr instanceof PropertyAccessExpression)
        return Node.createPropertyAccessExpression(snapshot(expr.expression), expr.property, expr.range);
    if (expr instanceof IdentifierExpression)
        return Node.createIdentifierExpression(expr.text, expr.range);
    return expr;
}
export function wordHelpers(source, resultTypes) {
    const helpers = new Map();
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
        const ret = body.statements.at(-1);
        if (!(ret instanceof ReturnStatement) || !ret.value)
            continue;
        const names = new Map(params.map(p => [p.name.text, true]));
        const writes = [];
        const accepted = body.statements.slice(0, -1).every(stmt => {
            if (stmt instanceof VariableStatement) {
                for (const decl of stmt.declarations) {
                    if (!decl.initializer || names.has(decl.name.text) ||
                        (decl.type && !simpleType(decl.type, "v128")) ||
                        !(decl.flags & (8 | 16)))
                        return false;
                    names.set(decl.name.text, !!(decl.flags & 16));
                    writes.push({ name: decl.name.text, value: snapshot(decl.initializer) });
                }
                return true;
            }
            const expr = stmt instanceof ExpressionStatement && stmt.expression;
            if (!(expr instanceof BinaryExpression) || expr.operator !== 101 ||
                !(expr.left instanceof IdentifierExpression) || !names.get(expr.left.text))
                return false;
            writes.push({ name: expr.left.text, value: snapshot(expr.right) });
            return true;
        });
        if (accepted && writes.length <= 8) {
            helpers.set(candidate.name.text, {
                params: params.map(p => p.name.text),
                writes,
                result: snapshot(ret.value),
                returnType,
            });
        }
    }
    return helpers;
}
