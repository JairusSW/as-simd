import { BinaryExpression, BlockStatement, CallExpression, ExpressionStatement, ForStatement, IdentifierExpression, IntegerLiteralExpression, ParenthesizedExpression, PropertyAccessExpression, UnaryPostfixExpression, UnaryPrefixExpression, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
function constant(expr) {
    if (!(expr instanceof IntegerLiteralExpression))
        return;
    const n = i64_to_f64(expr.value);
    return n >= 0 && n <= 0xffffffff ? n : undefined;
}
function declared(stmt) {
    return stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
}
function bound(expr, builtinMin) {
    if (builtinMin && expr instanceof CallExpression && expr.expression instanceof IdentifierExpression &&
        expr.expression.text === "min" && expr.args.length === 2 && expr.typeArguments?.length === 1 &&
        simpleType(expr.typeArguments[0], "u32")) {
        const limits = expr.args.map(constant).filter(n => n !== undefined);
        return limits.length ? Math.min(...limits) : undefined;
    }
    return constant(expr);
}
export function boundedPredicateCounters(body, capsWithMin, isZero, update) {
    const bounded = new WeakSet();
    walk(body, block => {
        if (!(block instanceof BlockStatement))
            return;
        const bounds = new Map();
        for (const [pos, stmt] of block.statements.entries()) {
            const local = declared(stmt);
            if (local) {
                if (local.flags & 8 && (!local.type || simpleType(local.type, "u32"))) {
                    const cap = bound(local.initializer, capsWithMin);
                    if (cap !== undefined)
                        bounds.set(local.name.text, cap);
                }
                continue;
            }
            if (!(stmt instanceof ForStatement) || !(stmt.body instanceof BlockStatement))
                continue;
            const counter = declared(block.statements[pos - 1] ?? null);
            const index = declared(stmt.initializer);
            if (!counter || !(counter.flags & 16) || !index || !(index.flags & 16) ||
                !simpleType(index.type ?? undefined, "u32") || constant(index.initializer) !== 0 ||
                counter.name.text === index.name.text)
                continue;
            const { condition, incrementor } = stmt;
            if (!(condition instanceof BinaryExpression) || condition.operator !== 72 ||
                !(condition.left instanceof IdentifierExpression) || condition.left.text !== index.name.text ||
                !(incrementor instanceof UnaryPostfixExpression || incrementor instanceof UnaryPrefixExpression) ||
                incrementor.operator !== 87 || !(incrementor.operand instanceof IdentifierExpression) ||
                incrementor.operand.text !== index.name.text)
                continue;
            const limit = condition.right instanceof IdentifierExpression ? bounds.get(condition.right.text) : constant(condition.right);
            if (limit === undefined || (condition.right instanceof IdentifierExpression &&
                (condition.right.text === counter.name.text || condition.right.text === index.name.text)))
                continue;
            for (const inner of stmt.body.statements) {
                if (!(inner instanceof ExpressionStatement) || !(inner.expression instanceof BinaryExpression))
                    continue;
                const { left, right, operator } = inner.expression;
                if (operator !== 101 || !(left instanceof IdentifierExpression) || left.text !== counter.name.text ||
                    !(right instanceof CallExpression))
                    continue;
                const increment = update(right);
                if (!increment || !increment.increment || !(increment.value instanceof IdentifierExpression) ||
                    increment.value.text !== counter.name.text || !isZero(counter.initializer, increment.width) ||
                    limit >= 2 ** Number(increment.width))
                    continue;
                let otherWrite = false;
                walk(stmt.body, (node, parent) => {
                    if (!(node instanceof IdentifierExpression) ||
                        (parent instanceof PropertyAccessExpression && parent.property === node))
                        return;
                    if (node.text === counter.name.text && node !== left && node !== increment.value)
                        otherWrite = true;
                    if (node.text === index.name.text && (parent instanceof ParenthesizedExpression ||
                        parent instanceof BinaryExpression && parent.left === node &&
                            parent.operator >= 101 && parent.operator <= 113 ||
                        (parent instanceof UnaryPrefixExpression || parent instanceof UnaryPostfixExpression) &&
                            (parent.operator === 87 || parent.operator === 88)))
                        otherWrite = true;
                });
                if (!otherWrite)
                    bounded.add(right);
            }
        }
    });
    return bounded;
}
