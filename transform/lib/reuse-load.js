import { BlockStatement, CallExpression, DeclarationStatement, DecoratorKind, DoStatement, ForStatement, FunctionDeclaration, IdentifierExpression, Node, ParameterNode, PropertyAccessExpression, VariableDeclaration, WhileStatement, } from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
const freshBitwise = new Map([
    ["and", 2],
    ["or", 2],
    ["xor", 2],
    ["andnot", 2],
    ["not", 1],
    ["bitselect", 3],
]);
function readsWords(call, value) {
    const member = call.expression;
    return (process.env["AS_SIMD_REUSE_BITWISE"] !== "0" &&
        member instanceof PropertyAccessExpression &&
        member.expression instanceof IdentifierExpression &&
        member.expression.text === "v128" &&
        !call.typeArguments?.length &&
        freshBitwise.get(member.property.text) === call.args.length &&
        call.args.includes(value));
}
export function reuseLoopLoads(source, words, helperCount, statement) {
    const generated = new Set(Array.from({ length: helperCount }, (_, i) => words + i));
    const declarations = new Map();
    for (const stmt of source.statements)
        walk(stmt, (node) => {
            if (node instanceof DeclarationStatement || node instanceof ParameterNode)
                declarations.set(node.name.text, (declarations.get(node.name.text) ?? 0) + 1);
        });
    const wrappers = new Map();
    const functions = source.statements.filter((s) => s instanceof FunctionDeclaration && s.body instanceof BlockStatement);
    for (const fn of functions) {
        if (declarations.get(fn.name.text) !== 1 ||
            fn.typeParameters?.length ||
            fn.signature.parameters.some((p) => p.initializer) ||
            fn.decorators?.some((d) => d.decoratorKind !== DecoratorKind.Inline))
            continue;
        const safe = new Set();
        for (const [index, param] of fn.signature.parameters.entries()) {
            if (!simpleType(param.type, "v128"))
                continue;
            let readOnly = true;
            walk(fn.body, (node, parent) => {
                if (node instanceof FunctionDeclaration)
                    readOnly = false;
                if (node instanceof IdentifierExpression &&
                    node.text === param.name.text)
                    readOnly &&=
                        parent instanceof CallExpression &&
                            (readsWords(parent, node) ||
                                (parent.args.includes(node) &&
                                    parent.expression instanceof IdentifierExpression &&
                                    generated.has(parent.expression.text)));
            });
            if (readOnly)
                safe.add(index);
        }
        wrappers.set(fn.name.text, safe);
    }
    let nextSlot = 0;
    for (const fn of functions) {
        const body = fn.body;
        const refs = new Map();
        const parents = new Map();
        const loads = [];
        let nested = false;
        walk(body, (node, parent) => {
            parents.set(node, parent);
            if (node instanceof FunctionDeclaration)
                nested = true;
            if (node instanceof IdentifierExpression) {
                const group = refs.get(node.text) ?? [];
                group.push([node, parent]);
                refs.set(node.text, group);
            }
            if (node instanceof VariableDeclaration &&
                node.flags & 8 &&
                (!node.type || simpleType(node.type, "v128")) &&
                node.initializer instanceof CallExpression) {
                const member = node.initializer.expression;
                if (member instanceof PropertyAccessExpression &&
                    member.expression instanceof IdentifierExpression &&
                    member.expression.text === "v128" &&
                    member.property.text === "load" &&
                    !node.initializer.typeArguments?.length &&
                    node.initializer.args.length >= 1 &&
                    node.initializer.args.length <= 3)
                    loads.push(node);
            }
        });
        if (nested)
            continue;
        for (const variable of loads) {
            let loop = parents.get(variable);
            while (loop &&
                !(loop instanceof DoStatement ||
                    loop instanceof ForStatement ||
                    loop instanceof WhileStatement))
                loop = parents.get(loop);
            if (!loop)
                continue;
            const uses = refs.get(variable.name.text);
            if (!uses.every(([id, parent]) => {
                if (id === variable.name)
                    return true;
                if (parent instanceof CallExpression && readsWords(parent, id))
                    return true;
                if (!(parent instanceof CallExpression) ||
                    !(parent.expression instanceof IdentifierExpression))
                    return false;
                const index = parent.args.indexOf(id);
                return (index >= 0 &&
                    (generated.has(parent.expression.text) ||
                        wrappers.get(parent.expression.text)?.has(index)));
            }))
                continue;
            const call = variable.initializer;
            const name = words + "Slot" + nextSlot++;
            const id = (s) => Node.createIdentifierExpression(s, call.range);
            body.statements.unshift(statement("let " + name + ": v128 | null = null;"));
            call.expression = Node.createPropertyAccessExpression(id(words), id("reload"), call.range);
            call.args.unshift(id(name));
            variable.initializer = Node.createBinaryExpression(101, id(name), call, call.range);
        }
    }
}
