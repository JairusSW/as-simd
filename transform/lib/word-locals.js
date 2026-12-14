import { BinaryExpression, BlockStatement, CallExpression, ExpressionStatement, FunctionDeclaration, IdentifierExpression, Node, PropertyAccessExpression, TernaryExpression, VariableDeclaration, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";
export function separateShadowedVectors(body, parameters, prefix, isVector, distinguishSiblings) {
    const parents = new WeakMap();
    const bindings = new Map();
    let nested = false;
    walk(body, (node, parent) => {
        if (parent)
            parents.set(node, parent);
        if (node instanceof FunctionDeclaration)
            nested = true;
        if (!(node instanceof VariableDeclaration))
            return;
        const group = bindings.get(node.name.text);
        if (group)
            group.push(node);
        else
            bindings.set(node.name.text, [node]);
    });
    if (nested)
        return;
    const scopeOf = (node) => {
        const statement = parents.get(node);
        const scope = statement instanceof VariableStatement && parents.get(statement);
        if (scope instanceof BlockStatement &&
            (node.flags & (8 | 16)))
            return scope;
        return undefined;
    };
    let next = 0;
    const rename = (name, declaration, scope) => {
        const occurrences = [declaration.name];
        let uncertain = false;
        walk(scope, (node, parent) => {
            if (!(node instanceof IdentifierExpression) ||
                node.text !== name ||
                node === declaration.name)
                return;
            if (parent instanceof PropertyAccessExpression &&
                parent.property === node)
                return;
            if (node.range.start < declaration.range.end ||
                !((parent instanceof CallExpression && parent.args.includes(node)) ||
                    (parent instanceof BinaryExpression &&
                        parent.operator === 101) ||
                    (parent instanceof VariableDeclaration && parent.initializer === node))) {
                uncertain = true;
                return;
            }
            occurrences.push(node);
        });
        if (!uncertain) {
            const replacement = prefix + "Lexical" + next++;
            for (const node of occurrences)
                node.text = replacement;
        }
    };
    for (const [name, group] of bindings) {
        if (parameters.has(name) || group.length < 2)
            continue;
        const scopes = group.map(scopeOf);
        if (distinguishSiblings && scopes.every(scope => scope instanceof BlockStatement) &&
            scopes.every((scope, i) => scopes.slice(0, i).every(previous => previous.range.end <= scope.range.start || scope.range.end <= previous.range.start))) {
            for (const [i, declaration] of group.entries())
                if (isVector(declaration))
                    rename(name, declaration, scopes[i]);
            continue;
        }
        if (group.length !== 2 || !group.every(isVector) || !scopes.includes(body))
            continue;
        const i = scopes[0] === body ? 1 : 0;
        const inner = scopes[i];
        if (inner && inner !== body)
            rename(name, group[i], inner);
    }
}
export function lowerWordLocals(body, locals, prefix, statement, lower, checkpoint, conditionalWrites, prepare) {
    walk(body, (node, parent) => {
        if (!(node instanceof IdentifierExpression))
            return;
        const local = locals.get(node.text);
        if (!local || local.declaration.name === node)
            return;
        if (node.range.start < local.declaration.range.end ||
            node.range.end > local.scope.range.end ||
            (parent instanceof BinaryExpression &&
                parent.left === node &&
                parent.operator === 101 &&
                local.declaration.flags & 8)) {
            locals.delete(node.text);
        }
    });
    for (let attempt = 0; locals.size && attempt < 4; attempt++) {
        const reset = checkpoint();
        const undo = prepare?.(locals) ?? [];
        const failed = new Set();
        const declarations = new Set();
        const write = (local, input, initializer, depth = 0) => {
            if (conditionalWrites && input instanceof TernaryExpression) {
                if (depth === 8)
                    return;
                const yes = write(local, input.ifThen, initializer, depth + 1);
                const no = yes && write(local, input.ifElse, initializer, depth + 1);
                return yes && no
                    ? Node.createTernaryExpression(input.condition, yes, no, input.range)
                    : undefined;
            }
            const range = input.range;
            const id = (name) => Node.createIdentifierExpression(name, range);
            const prop = (receiver, name) => Node.createPropertyAccessExpression(receiver, id(name), range);
            const callee = id(local.lo);
            const call = Node.createCallExpression(callee, null, [], range);
            lower(call, locals, input);
            if (call.expression === callee)
                return;
            const assign = (name, value) => Node.createBinaryExpression(101, id(name), value, range);
            const high = Node.createCallExpression(prop(prop(id(prefix), "lane"), "take_hi"), null, [], range);
            const expressions = [
                assign(local.lo, call),
                assign(local.hi, high),
            ];
            if (initializer)
                expressions.push(Node.createIntegerLiteralExpression(i64_new(0), range));
            return Node.createCommaExpression(expressions, range);
        };
        walk(body, (node) => {
            if (node instanceof VariableDeclaration && node.initializer) {
                const local = locals.get(node.name.text);
                if (local?.declaration !== node)
                    return;
                const { initializer, type } = node;
                const value = write(local, initializer, true);
                if (!value) {
                    failed.add(node.name.text);
                    return;
                }
                undo.push(() => {
                    node.initializer = initializer;
                    node.type = type;
                });
                node.type = null;
                node.initializer = value;
                declarations.add(node.name);
            }
            else if (node instanceof ExpressionStatement &&
                node.expression instanceof BinaryExpression) {
                const original = node.expression;
                if (original.operator !== 101 ||
                    !(original.left instanceof IdentifierExpression))
                    return;
                const local = locals.get(original.left.text);
                if (!local)
                    return;
                const value = write(local, original.right, false);
                if (!value) {
                    failed.add(original.left.text);
                    return;
                }
                undo.push(() => {
                    node.expression = original;
                });
                node.expression = value;
            }
            else if (node instanceof CallExpression) {
                let readsLocal = false;
                for (const arg of node.args)
                    walk(arg, (child) => {
                        if (child instanceof IdentifierExpression && locals.has(child.text))
                            readsLocal = true;
                    });
                if (!readsLocal)
                    return;
                const { expression, args, typeArguments } = node;
                lower(node, locals);
                if (node.expression !== expression)
                    undo.push(() => {
                        node.expression = expression;
                        node.args = args;
                        node.typeArguments = typeArguments;
                    });
            }
        });
        walk(body, (node) => {
            if (node instanceof IdentifierExpression &&
                locals.has(node.text) &&
                !declarations.has(node))
                failed.add(node.text);
        });
        if (!failed.size) {
            for (const { lo, hi } of locals.values())
                body.statements.unshift(statement(`let ${lo}: u64 = 0, ${hi}: u64 = 0;`));
            return locals.keys();
        }
        for (const restore of undo.reverse())
            restore();
        reset();
        for (const name of failed)
            locals.delete(name);
    }
    return [];
}
