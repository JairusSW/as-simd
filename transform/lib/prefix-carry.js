import { BlockStatement, CallExpression, DeclarationStatement, FunctionDeclaration, IdentifierExpression, ImportStatement, IntegerLiteralExpression, Node, ParameterNode, PropertyAccessExpression, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
const widths = new Map([["i8x16", 1], ["i16x8", 2], ["i32x4", 4], ["i64x2", 8]]);
const reserved = new Set(["v128", ...widths.keys()]);
function intrinsic(expr) {
    if (!(expr instanceof CallExpression) || expr.typeArguments?.length ||
        !(expr.expression instanceof PropertyAccessExpression) ||
        !(expr.expression.expression instanceof IdentifierExpression))
        return;
    return expr.expression.expression.text + "." + expr.expression.property.text;
}
function literal(expr) {
    return expr instanceof IntegerLiteralExpression ? i64_to_f64(expr.value) : undefined;
}
function shuffle(expr) {
    if (!(expr instanceof CallExpression) || intrinsic(expr) !== "i8x16.shuffle" || expr.args.length !== 18)
        return;
    const mask = expr.args.slice(2).map(literal);
    if (mask.every(index => index !== undefined && index >= 0 && index <= 31))
        return { call: expr, left: expr.args[0], right: expr.args[1], mask: mask };
    return undefined;
}
function declaration(block, i) {
    const statement = block.statements[i];
    if (!(statement instanceof VariableStatement) || statement.declarations.length !== 1)
        return;
    const [decl] = statement.declarations;
    if ((decl.flags & 8) && (!decl.type || simpleType(decl.type, "v128")) && decl.initializer)
        return decl;
    return undefined;
}
function zero(expr) {
    return expr instanceof CallExpression && intrinsic(expr) === "i8x16.splat" &&
        expr.args.length === 1 && literal(expr.args[0]) === 0;
}
function reads(expr, name) {
    return expr instanceof IdentifierExpression && expr.text === name;
}
export function schedulePrefixCarries(source, aliases) {
    if (!source.text.includes("shuffle"))
        return 0;
    if (aliases && [...aliases].some(([from, to]) => reserved.has(from) || reserved.has(to)))
        return 0;
    let shadowed = false;
    for (const stmt of source.statements)
        walk(stmt, node => {
            if (((node instanceof DeclarationStatement || node instanceof ParameterNode) && reserved.has(node.name.text)) ||
                (node instanceof ImportStatement && (reserved.has(node.namespaceName?.text ?? "") ||
                    node.declarations?.some(decl => reserved.has(decl.name.text)))) ||
                (node instanceof FunctionDeclaration && node.typeParameters?.some(param => reserved.has(param.name.text))))
                shadowed = true;
        });
    if (shadowed)
        return 0;
    let rewrites = 0;
    for (const stmt of source.statements) {
        if (!(stmt instanceof FunctionDeclaration) || !stmt.body)
            continue;
        const references = new Map();
        let nested = false;
        walk(stmt.body, node => {
            if (node instanceof FunctionDeclaration)
                nested = true;
            if (node instanceof IdentifierExpression)
                references.set(node.text, (references.get(node.text) ?? 0) + 1);
        });
        if (nested)
            continue;
        walk(stmt.body, block => {
            if (!(block instanceof BlockStatement))
                return;
            for (let i = 0; i < block.statements.length; ++i) {
                const first = declaration(block, i);
                if (!first)
                    continue;
                const add = first.initializer;
                if (!(add instanceof CallExpression) || add.args.length !== 2)
                    continue;
                const op = intrinsic(add);
                const width = op === "v128.xor" ? 1 : op?.endsWith(".add") ? widths.get(op.slice(0, -4)) : undefined;
                if (!width)
                    continue;
                const incoming = shuffle(add.args[1]);
                if (!incoming || !zero(incoming.right) || !(incoming.left instanceof IdentifierExpression))
                    continue;
                const stride = 16 - incoming.mask[0];
                if (stride < width || stride > 8 || stride % width ||
                    !incoming.mask.every((index, lane) => lane < stride ? index === 16 - stride + lane : index >= 16))
                    continue;
                let last = first, cursor = i;
                for (let offset = stride; offset < 16; offset *= 2) {
                    if (references.get(last.name.text) !== 3)
                        break;
                    const next = declaration(block, cursor + 1);
                    if (!next)
                        break;
                    const step = next.initializer;
                    if (!(step instanceof CallExpression) || intrinsic(step) !== op || step.args.length !== 2 ||
                        !reads(step.args[0], last.name.text))
                        break;
                    const shifted = shuffle(step.args[1]);
                    if (!shifted || !zero(shifted.left) || !reads(shifted.right, last.name.text) ||
                        !shifted.mask.every((index, lane) => lane < offset ? index < 16 : index === 16 + lane - offset))
                        break;
                    last = next;
                    ++cursor;
                }
                if (2 ** (cursor - i) * stride < 16)
                    continue;
                first.initializer = add.args[0];
                const repeat = Node.createCallExpression(incoming.call.expression, null, [
                    incoming.left,
                    Node.createIdentifierExpression(incoming.left.text, incoming.left.range),
                    ...incoming.mask.map((_, lane) => Node.createIntegerLiteralExpression(i64_new(16 - stride + lane % stride), add.range)),
                ], add.range);
                last.initializer = Node.createCallExpression(add.expression, null, [last.initializer, repeat], add.range);
                rewrites++;
                i = cursor;
            }
        });
    }
    return rewrites;
}
