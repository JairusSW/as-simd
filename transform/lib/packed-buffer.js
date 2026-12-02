import { BinaryExpression, CallExpression, DeclarationStatement, DecoratorKind, ElementAccessExpression, ExpressionStatement, FunctionDeclaration, IdentifierExpression, ImportStatement, NamedTypeNode, NewExpression, Node, ParameterNode, PropertyAccessExpression, ReturnStatement, VariableDeclaration, } from "assemblyscript/dist/assemblyscript.js";
import { walk, simpleType } from "./source-tree.js";
function vectorArray(type) {
    return (type instanceof NamedTypeNode &&
        !type.name.next &&
        !type.isNullable &&
        type.name.identifier.text === "StaticArray" &&
        type.typeArguments?.length === 1 &&
        simpleType(type.typeArguments[0], "v128"));
}
function vectorConstructor(init) {
    if (init instanceof NewExpression &&
        init.typeName.identifier.text === "StaticArray" &&
        !init.typeName.next &&
        init.typeArguments?.length === 1 &&
        simpleType(init.typeArguments[0], "v128"))
        return true;
    return false;
}
function safeUse(id, parent) {
    return ((parent instanceof ElementAccessExpression && parent.expression === id) ||
        (parent instanceof PropertyAccessExpression &&
            parent.expression === id &&
            parent.property.text === "length") ||
        (parent instanceof CallExpression &&
            parent.args.length === 1 &&
            parent.args[0] === id &&
            parent.expression instanceof IdentifierExpression &&
            parent.expression.text === "changetype" &&
            parent.typeArguments?.length === 1 &&
            simpleType(parent.typeArguments[0], "usize")));
}
function vectorCall(expr, name, arity) {
    return (expr instanceof CallExpression &&
        !expr.typeArguments?.length &&
        expr.args.length === arity &&
        expr.expression instanceof PropertyAccessExpression &&
        expr.expression.property.text === name &&
        expr.expression.expression instanceof IdentifierExpression &&
        expr.expression.expression.text === "v128");
}
function fuseArrayTransfers(statements, packed, alias) {
    let changed = false;
    for (const stmt of statements) {
        const expr = stmt.expression;
        let method, args;
        if (expr instanceof BinaryExpression &&
            expr.operator === 101 &&
            expr.left instanceof ElementAccessExpression &&
            packed.has(expr.left) &&
            vectorCall(expr.right, "load", 1)) {
            method = "copyFrom";
            args = [
                expr.left.expression,
                expr.left.elementExpression,
                expr.right.args[0],
            ];
        }
        else if (vectorCall(expr, "store", 2) &&
            expr.args[1] instanceof ElementAccessExpression &&
            packed.has(expr.args[1])) {
            method = "copyTo";
            const element = expr.args[1];
            args = [expr.args[0], element.expression, element.elementExpression];
        }
        else if (vectorCall(expr, "store", 2) &&
            expr.args[1] instanceof CallExpression &&
            packed.has(expr.args[1]) &&
            expr.args[1].expression instanceof PropertyAccessExpression) {
            const at = expr.args[1];
            method = "copyAtTo";
            args = [
                expr.args[0],
                at.expression.expression,
                at.args[0],
            ];
        }
        else
            continue;
        const id = (s) => Node.createIdentifierExpression(s, expr.range);
        changed = true;
        stmt.expression = Node.createCallExpression(Node.createPropertyAccessExpression(id(alias), id(method), expr.range), null, args, expr.range);
    }
    return changed;
}
export function lowerPackedBuffers(source, alias, native = false) {
    const reserved = new Set(["StaticArray", "v128", "changetype", "usize"]);
    const functions = [];
    const statements = [];
    const packedMethods = process.env["AS_SIMD_PACKED_METHODS"] !== "0";
    const methodReceivers = new Set();
    const atCalls = new Map();
    const identifiers = new Map();
    let shadowed = false;
    for (const statement of source.statements)
        walk(statement, (node, parent) => {
            if (node instanceof ExpressionStatement)
                statements.push(node);
            if (packedMethods &&
                node instanceof CallExpression &&
                node.expression instanceof PropertyAccessExpression) {
                const method = node.expression.property.text;
                if (method === "at" ||
                    (parent instanceof ExpressionStatement &&
                        ((method === "fill" && node.args.length === 1) ||
                            method === "reverse" ||
                            method === "copyWithin"))) {
                    methodReceivers.add(node.expression.expression);
                    if (method === "at" &&
                        process.env["AS_SIMD_PACKED_AT"] !== "0" &&
                        node.args.length === 1 &&
                        !node.typeArguments?.length)
                        atCalls.set(node.expression.expression, node);
                }
            }
            if (node instanceof FunctionDeclaration && node.body)
                functions.push(node);
            if (node instanceof DeclarationStatement || node instanceof ParameterNode)
                shadowed ||= reserved.has(node.name.text);
            if (node instanceof ImportStatement && node.namespaceName)
                shadowed ||= reserved.has(node.namespaceName.text);
            const params = node.typeParameters;
            if (params?.some((p) => reserved.has(p.name.text)))
                shadowed = true;
            if (node instanceof IdentifierExpression) {
                const refs = identifiers.get(node.text) ?? [];
                refs.push([node, parent]);
                identifiers.set(node.text, refs);
            }
        });
    if (shadowed)
        return false;
    const edges = new Map();
    const invalid = new Set();
    const inputs = new Map();
    const results = new Map();
    const constructors = new Map();
    const connect = (a, b) => {
        edges.get(a).add(b);
        edges.get(b).add(a);
    };
    for (const fn of functions) {
        if (!source.statements.includes(fn) ||
            fn.flags & 2 ||
            fn.decorators?.some((d) => d.decoratorKind !== DecoratorKind.Inline) ||
            fn.typeParameters?.length)
            continue;
        const uses = identifiers.get(fn.name.text);
        if (!uses.every(([id, parent]) => id === fn.name ||
            (parent instanceof CallExpression && parent.expression === id)))
            continue;
        const calls = uses
            .filter(([id]) => id !== fn.name)
            .map(([, p]) => p);
        if (vectorArray(fn.signature.returnType)) {
            edges.set(fn, new Set());
            for (const call of calls)
                results.set(call, fn);
        }
        for (const [index, param] of fn.signature.parameters.entries()) {
            if (!vectorArray(param.type) || param.initializer)
                continue;
            edges.set(param, new Set());
            for (const call of calls) {
                const arg = call.args[index];
                if (arg)
                    inputs.set(arg, param);
                else
                    invalid.add(param);
            }
        }
    }
    const packed = new Set();
    const elements = new Map();
    const resolved = new Set();
    const inspectedCalls = new Set();
    for (const fn of functions) {
        const bindings = new Map();
        const refs = [];
        let nested = false;
        walk(fn, (node, parent) => {
            if (node instanceof FunctionDeclaration && node !== fn)
                nested = true;
            if (node instanceof VariableDeclaration ||
                node instanceof ParameterNode) {
                const list = bindings.get(node.name.text) ?? [];
                list.push(node);
                bindings.set(node.name.text, list);
            }
            if (node instanceof IdentifierExpression ||
                node instanceof CallExpression ||
                node instanceof NewExpression ||
                node instanceof ReturnStatement)
                refs.push([node, parent]);
        });
        for (const list of bindings.values()) {
            for (const binding of list) {
                if (binding instanceof VariableDeclaration &&
                    binding.flags & 8 &&
                    (!binding.type || vectorArray(binding.type)) &&
                    binding.initializer &&
                    (vectorConstructor(binding.initializer) ||
                        results.has(binding.initializer) ||
                        binding.initializer instanceof IdentifierExpression)) {
                    edges.set(binding, new Set());
                    inputs.set(binding.initializer, binding);
                }
                if (edges.has(binding) && (nested || list.length !== 1))
                    invalid.add(binding);
            }
        }
        if (nested) {
            invalid.add(fn);
            continue;
        }
        if (edges.has(fn)) {
            for (const [node] of refs)
                if (node instanceof ReturnStatement && node.value)
                    inputs.set(node.value, fn);
        }
        for (const [node, parent] of refs) {
            const access = parent instanceof ElementAccessExpression && parent.expression === node
                ? parent
                : atCalls.get(node);
            if (native && access && node instanceof IdentifierExpression) {
                const list = bindings.get(node.text);
                if (list?.length === 1 && vectorArray(list[0].type))
                    packed.add(access);
            }
            const target = inputs.get(node);
            if (target && vectorConstructor(node)) {
                const list = constructors.get(target) ?? [];
                list.push(node);
                constructors.set(target, list);
                resolved.add(node);
                continue;
            }
            let producer = results.get(node);
            if (producer)
                inspectedCalls.add(node);
            if (node instanceof IdentifierExpression) {
                const list = bindings.get(node.text);
                if (list?.length === 1 && list[0].name !== node && edges.has(list[0]))
                    producer = list[0];
            }
            if (!producer)
                continue;
            if (target) {
                connect(producer, target);
                resolved.add(node);
            }
            else if (!methodReceivers.has(node) && !safeUse(node, parent))
                invalid.add(producer);
            else if (access) {
                const uses = elements.get(producer) ?? [];
                uses.push(access);
                elements.set(producer, uses);
            }
        }
    }
    for (const [arg, target] of inputs)
        if (!resolved.has(arg))
            invalid.add(target);
    for (const [call, fn] of results)
        if (!inspectedCalls.has(call))
            invalid.add(fn);
    const seen = new Set();
    let changed = false;
    for (const start of edges.keys()) {
        if (seen.has(start))
            continue;
        const group = [start];
        seen.add(start);
        for (const binding of group)
            for (const other of edges.get(binding)) {
                if (!seen.has(other)) {
                    seen.add(other);
                    group.push(other);
                }
            }
        if (group.some((b) => invalid.has(b)) ||
            !group.some((b) => constructors.has(b)))
            continue;
        for (const binding of group) {
            for (const use of elements.get(binding) ?? [])
                packed.add(use);
            if (native)
                continue;
            for (const init of constructors.get(binding) ?? []) {
                init.typeName.identifier = Node.createIdentifierExpression(alias, init.typeName.range);
                init.typeArguments = null;
            }
            const type = binding instanceof FunctionDeclaration
                ? binding.signature.returnType
                : binding.type;
            if (vectorArray(type)) {
                type.name.identifier = Node.createIdentifierExpression(alias, type.name.range);
                type.typeArguments = null;
            }
        }
        changed = true;
    }
    if ((changed || packed.size) &&
        process.env["AS_SIMD_PACKED_TRANSFERS"] !== "0")
        return fuseArrayTransfers(statements, packed, alias) || !native;
    return changed && !native;
}
