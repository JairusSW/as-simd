import { BinaryExpression, BlockStatement, CallExpression, ExpressionStatement, IdentifierExpression, IntegerLiteralExpression, UnaryPostfixExpression, WhileStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";
export function wordStreamName(expr) {
    return expr instanceof IdentifierExpression ? expr.text : undefined;
}
export function wordStreamLoops(fn, count) {
    if (!(fn.body instanceof BlockStatement))
        return [];
    const params = new Map(fn.signature.parameters.map(param => [param.name.text, param.type]));
    const result = [];
    for (const loop of fn.body.statements) {
        if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement) ||
            loop.body.statements.length !== count + 1)
            continue;
        const { condition } = loop;
        if (!(condition instanceof UnaryPostfixExpression) || condition.operator !== 88)
            continue;
        const blocks = wordStreamName(condition.operand);
        if (!blocks || !simpleType(params.get(blocks), "u32"))
            continue;
        const [store, ...advances] = loop.body.statements;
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
            return cursor && simpleType(params.get(cursor), "usize") ? [cursor] : [];
        });
        if (cursors.length === count && new Set(cursors).size === count && cursors.includes(dst))
            result.push({ loop, call, dst, cursors, blocks });
    }
    return result;
}
export function wordStreamSetup({ loop, dst, blocks }, sources, helper, statement) {
    const cursors = [dst, ...sources];
    const done = helper + "Done";
    const advances = cursors.map(cursor => `${cursor} += usize(${done}) << 4;`);
    return { loop, setup: statement(`{
    const ${done} = ${helper}(${[...cursors, blocks].join(", ")});
    ${advances.join("\n")}
    ${blocks} -= ${done};
  }`) };
}
