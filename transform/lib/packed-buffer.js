import { ArrayLiteralExpression, BinaryExpression, BlockStatement, CallExpression, DeclarationStatement, DecoratorKind, ElementAccessExpression, ExpressionStatement, FloatLiteralExpression, FunctionDeclaration, IdentifierExpression, ExportStatement, ImportStatement, ImportDeclaration, IntegerLiteralExpression, NamedTypeNode, NamespaceDeclaration, NewExpression, Node, OmittedExpression, ParameterNode, ParenthesizedExpression, PropertyAccessExpression, ReturnStatement, TernaryExpression, TypeDeclaration, TypeParameterNode, VariableDeclaration, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { walk, simpleType } from "./source-tree.js";
const aliasesBySource = new WeakMap();
function bufferAliases(source) {
    const cached = aliasesBySource.get(source);
    if (cached)
        return cached;
    const lanes = new Set(["v128"]);
    const arrays = new Set();
    const shadowed = new WeakSet();
    const aliases = { lanes, arrays, shadowed };
    aliasesBySource.set(source, aliases);
    const defs = source.statements.filter((s) => s instanceof TypeDeclaration && !s.typeParameters?.length);
    if (!defs.length)
        return aliases;
    let size = 0;
    while (size !== lanes.size + arrays.size) {
        size = lanes.size + arrays.size;
        for (const def of defs) {
            const t = def.type, name = def.name.text;
            if (!(t instanceof NamedTypeNode) || t.name.next || t.isNullable)
                continue;
            const ref = t.name.identifier.text;
            if (!t.typeArguments?.length) {
                if (lanes.has(ref))
                    lanes.add(name);
                if (arrays.has(ref))
                    arrays.add(name);
            }
            else if (ref === "StaticArray" && t.typeArguments.length === 1 &&
                isLane(t.typeArguments[0], lanes))
                arrays.add(name);
        }
    }
    if (lanes.size === 1 && !arrays.size)
        return aliases;
    for (const statement of source.statements)
        walk(statement, (node, parent) => {
            if (!parent || !(node instanceof TypeParameterNode ||
                (node instanceof DeclarationStatement &&
                    (parent instanceof NamespaceDeclaration || parent instanceof BlockStatement))))
                return;
            const name = node.name.text;
            if (!lanes.has(name) && !arrays.has(name))
                return;
            walk(parent, use => {
                if (use instanceof NamedTypeNode && use.name.identifier.text === name)
                    shadowed.add(use);
            });
        });
    return aliases;
}
function isLane(type, names) {
    return type instanceof NamedTypeNode && !type.name.next && !type.isNullable &&
        !type.typeArguments?.length && names.has(type.name.identifier.text);
}
function vectorArray(type) {
    if (!(type instanceof NamedTypeNode) || type.name.next || type.isNullable)
        return false;
    const name = type.name.identifier.text;
    const aliases = bufferAliases(type.range.source);
    if (!type.typeArguments?.length)
        return !aliases.shadowed.has(type) && aliases.arrays.has(name);
    return name === "StaticArray" && type.typeArguments.length === 1 &&
        !aliases.shadowed.has(type.typeArguments[0]) && isLane(type.typeArguments[0], aliases.lanes);
}
function vectorConstructor(init) {
    if (!(init instanceof NewExpression) || init.typeName.identifier.text !== "StaticArray" ||
        init.typeName.next || init.typeArguments?.length !== 1)
        return false;
    const aliases = bufferAliases(init.range.source);
    const element = init.typeArguments[0];
    return !aliases.shadowed.has(element) && isLane(element, aliases.lanes);
}
function genericIdentity(fn) {
    const type = fn.typeParameters?.[0];
    const param = fn.signature.parameters[0];
    if (fn.typeParameters?.length !== 1 || !type || type.extendsType || type.defaultType ||
        fn.signature.parameters.length !== 1 || param.initializer ||
        !simpleType(fn.signature.returnType, type.name.text) || !simpleType(param.type, type.name.text) ||
        !(fn.body instanceof BlockStatement) || fn.body.statements.length !== 1)
        return false;
    const ret = fn.body.statements[0];
    return ret instanceof ReturnStatement && ret.value instanceof IdentifierExpression &&
        ret.value.text === param.name.text;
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
function mayInferDynamicArray(value) {
    if (value instanceof ArrayLiteralExpression)
        return true;
    if (value instanceof ParenthesizedExpression)
        return mayInferDynamicArray(value.expression);
    return value instanceof TernaryExpression &&
        (mayInferDynamicArray(value.ifThen) || mayInferDynamicArray(value.ifElse));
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
function fuseArrayTransfers(statements, packed, alias, changedSources) {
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
        changedSources?.add(stmt.range.source);
        stmt.expression = Node.createCallExpression(Node.createPropertyAccessExpression(id(alias), id(method), expr.range), null, args, expr.range);
    }
    return changed;
}
export function lowerPackedBuffers(source, alias, globalTargets, native = false, enableRawTypeId) {
    return lowerGroups([source], alias, native, globalTargets, undefined, undefined, enableRawTypeId);
}
export function lowerImportedBuffers(sources, allSources, alias, globalTargets) {
    const linked = new Map();
    const participants = new Set();
    const changed = new Set();
    const eligible = new Set(sources);
    const incoming = new Map();
    const parsedPaths = new Set(allSources.map(source => source.internalPath));
    for (const owner of allSources) {
        for (const stmt of owner.statements) {
            if (!(stmt instanceof ImportStatement || stmt instanceof ExportStatement) ||
                !stmt.internalPath)
                continue;
            const requested = stmt.internalPath;
            const target = !parsedPaths.has(requested) && parsedPaths.has(requested + "/index")
                ? requested + "/index" : requested;
            const uses = incoming.get(target) ?? [];
            uses.push({ owner, stmt });
            incoming.set(target, uses);
        }
    }
    for (const source of sources) {
        if (source.sourceKind !== 0 ||
            !source.text.includes("StaticArray"))
            continue;
        const providers = source.statements.filter((s) => s instanceof FunctionDeclaration &&
            !!(s.flags & 2) &&
            (vectorArray(s.signature.returnType) ||
                s.signature.parameters.some((p) => vectorArray(p.type))));
        if (!providers.length)
            continue;
        for (const fn of providers) {
            const uses = [];
            const pending = [{ path: source.internalPath, name: fn.name.text }];
            const seen = new Set();
            let opaque = false;
            while (pending.length && !opaque) {
                const { path, name } = pending.pop();
                const symbol = path + "/" + name;
                if (seen.has(symbol))
                    continue;
                seen.add(symbol);
                if (globalTargets.has(symbol)) {
                    opaque = true;
                    break;
                }
                for (const { owner, stmt } of incoming.get(path) ?? []) {
                    if (stmt instanceof ImportStatement && stmt.declarations) {
                        for (const decl of stmt.declarations) {
                            if (decl.foreignName.text !== name)
                                continue;
                            if (!eligible.has(owner)) {
                                opaque = true;
                                break;
                            }
                            uses.push({ source: owner, name: decl.name, foreign: decl.foreignName });
                        }
                    }
                    else if (stmt instanceof ImportStatement && stmt.namespaceName && eligible.has(owner)) {
                        uses.push({ source: owner, name: stmt.namespaceName, member: name });
                    }
                    else if (stmt instanceof ExportStatement) {
                        const aliases = stmt.members
                            ? stmt.members.filter(m => m.localName.text === name).map(m => m.exportedName.text)
                            : name === "default" ? [] : [name];
                        if (!aliases.length)
                            continue;
                        if (!eligible.has(owner) || owner.sourceKind !== 0 ||
                            (!stmt.members && owner.statements.length !== 1)) {
                            opaque = true;
                            break;
                        }
                        for (const alias of aliases)
                            pending.push({ path: owner.internalPath, name: alias });
                    }
                    else {
                        opaque = true;
                        break;
                    }
                }
            }
            if (opaque || !uses.length)
                continue;
            linked.set(fn, uses);
            participants.add(source);
            for (const use of uses)
                participants.add(use.source);
        }
    }
    if (linked.size)
        lowerGroups([...participants], alias, false, globalTargets, linked, changed);
    return changed;
}
function publicBufferSlots(source, typeIds) {
    const slots = new Set();
    const scalar = /^(?:void|bool|[iu](?:8|16|32|64|size)|f(?:32|64))$/;
    for (const stmt of source.statements) {
        if (stmt instanceof TypeDeclaration && !scalar.test(stmt.name.text))
            continue;
        if (stmt instanceof VariableStatement && !stmt.decorators?.length &&
            stmt.declarations.every(decl => (decl.flags & 8) && !scalar.test(decl.name.text) &&
                (decl.initializer instanceof IntegerLiteralExpression ||
                    decl.initializer instanceof FloatLiteralExpression ||
                    (decl.initializer instanceof CallExpression && typeIds.has(decl.initializer))) &&
                (!decl.type || (decl.type instanceof NamedTypeNode && !decl.type.name.next &&
                    !decl.type.isNullable && !decl.type.typeArguments?.length &&
                    scalar.test(decl.type.name.identifier.text)))))
            continue;
        if (stmt instanceof ImportStatement) {
            if (stmt.declarations?.some(d => scalar.test(d.name.text)))
                return new Set();
            continue;
        }
        if (!(stmt instanceof FunctionDeclaration))
            return new Set();
        if (!(stmt.flags & 2))
            continue;
        const sig = stmt.signature;
        for (const type of [sig.returnType, ...sig.parameters.map(p => p.type)]) {
            if (vectorArray(type))
                continue;
            if (!(type instanceof NamedTypeNode) || type.name.next ||
                type.typeArguments?.length || !scalar.test(type.name.identifier.text))
                return new Set();
        }
        if (vectorArray(sig.returnType))
            slots.add(stmt);
        for (const param of sig.parameters)
            if (vectorArray(param.type))
                slots.add(param);
    }
    return slots;
}
function packedLiteral(parent, literal, alias) {
    const range = literal.range;
    const id = (name) => Node.createIdentifierExpression(name, range);
    const wrap = () => {
        const elements = literal.elementExpressions;
        const integer = (n) => Node.createIntegerLiteralExpression(i64_new(n), range);
        if (elements.length > 16)
            return Node.createCallExpression(Node.createPropertyAccessExpression(id(alias), id("fromLiteral"), range), null, [literal], range);
        let buffer = Node.createNewExpression(Node.createSimpleTypeName(alias, range), null, [integer(elements.length)], range);
        for (const [i, element] of elements.entries()) {
            if (!element || element instanceof OmittedExpression)
                continue;
            buffer = Node.createCallExpression(Node.createPropertyAccessExpression(buffer, id("initialize"), range), null, [integer(i), element], range);
        }
        return buffer;
    };
    if (parent instanceof ReturnStatement && parent.value === literal)
        return () => { parent.value = wrap(); };
    if (parent instanceof VariableDeclaration && parent.initializer === literal)
        return () => { parent.initializer = wrap(); };
    if (parent instanceof BinaryExpression && parent.right === literal)
        return () => { parent.right = wrap(); };
    if (parent instanceof ParenthesizedExpression)
        return () => { parent.expression = wrap(); };
    if (parent instanceof TernaryExpression && parent.ifThen === literal)
        return () => { parent.ifThen = wrap(); };
    if (parent instanceof TernaryExpression && parent.ifElse === literal)
        return () => { parent.ifElse = wrap(); };
    if (parent instanceof CallExpression) {
        const index = parent.args.indexOf(literal);
        if (index >= 0)
            return () => { parent.args[index] = wrap(); };
    }
    return null;
}
function lowerGroups(sources, alias, native, globalTargets, linked, changedSources, enableRawTypeId) {
    const reserved = new Set(["StaticArray", "v128", "changetype", "usize"]);
    if (enableRawTypeId)
        reserved.add("idof");
    const functions = [];
    const statements = [];
    const packedMethods = process.env["AS_SIMD_PACKED_METHODS"] !== "0";
    const packedConcats = process.env["AS_SIMD_PACKED_CONCAT"] !== "0";
    const atReceivers = new Set();
    const chained = new Map();
    const receivers = new Map();
    const staticSlices = new Set();
    const staticConcats = new Set();
    const concatOperands = new Map();
    function origin(value) {
        while (receivers.has(value))
            value = receivers.get(value);
        return value;
    }
    const atCalls = new Map();
    const moduleRefs = new Map();
    const memberCalls = new Map();
    const owners = new Map();
    const externalSlots = new Set();
    let shadowed = false;
    for (const source of sources) {
        const identifiers = new Map();
        moduleRefs.set(source, identifiers);
        for (const statement of source.statements) {
            if (statement instanceof FunctionDeclaration)
                owners.set(statement, source);
            walk(statement, (node, parent) => {
                if (node instanceof ExpressionStatement)
                    statements.push(node);
                if (linked && node instanceof PropertyAccessExpression && parent instanceof CallExpression &&
                    parent.expression === node)
                    memberCalls.set(node, parent);
                if (packedMethods &&
                    node instanceof CallExpression &&
                    node.expression instanceof PropertyAccessExpression) {
                    const method = node.expression.property.text;
                    const receiver = node.expression.expression;
                    const argc = node.args.length;
                    if (packedConcats && receiver instanceof IdentifierExpression && receiver.text === "StaticArray" &&
                        method === "concat" && argc === 2 && (!node.typeArguments?.length ||
                        (node.typeArguments.length === 1 && isLane(node.typeArguments[0], bufferAliases(source).lanes) &&
                            !bufferAliases(source).shadowed.has(node.typeArguments[0])))) {
                        staticConcats.add(node);
                        concatOperands.set(node, node.args[1]);
                        chained.set(node.args[0], [node, parent]);
                        receivers.set(node, node.args[0]);
                    }
                    else if (packedConcats && method === "concat" && argc === 1 &&
                        (!node.typeArguments?.length && !mayInferDynamicArray(node.args[0]) ||
                            (node.typeArguments?.length === 1 && vectorArray(node.typeArguments[0])))) {
                        concatOperands.set(node, node.args[0]);
                        chained.set(receiver, [node, parent]);
                        receivers.set(node, receiver);
                    }
                    else if (receiver instanceof IdentifierExpression && receiver.text === "StaticArray" &&
                        method === "slice" && argc >= 1 && argc <= 3 && (!node.typeArguments?.length ||
                        (node.typeArguments.length === 1 && isLane(node.typeArguments[0], bufferAliases(source).lanes) &&
                            !bufferAliases(source).shadowed.has(node.typeArguments[0])))) {
                        staticSlices.add(node);
                        chained.set(node.args[0], [node, parent]);
                        receivers.set(node, node.args[0]);
                    }
                    else if (!node.typeArguments?.length && method === "at" && argc === 1) {
                        atReceivers.add(receiver);
                        if (process.env["AS_SIMD_PACKED_AT"] !== "0")
                            atCalls.set(receiver, node);
                    }
                    else if ((!node.typeArguments?.length && ((method === "fill" && argc >= 1 && argc <= 3) ||
                        (method === "reverse" && argc === 0) ||
                        (method === "copyWithin" && argc >= 2 && argc <= 3))) || (method === "slice" && argc <= 2 && node.typeArguments?.length === 1 &&
                        vectorArray(node.typeArguments[0]))) {
                        chained.set(receiver, [node, parent]);
                        receivers.set(node, receiver);
                    }
                }
                if (node instanceof FunctionDeclaration && node.body)
                    functions.push(node);
                if (node instanceof DeclarationStatement ||
                    node instanceof ParameterNode)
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
        }
    }
    if (shadowed)
        return false;
    const edges = new Map();
    const invalid = new Set();
    const inputs = new Map();
    const results = new Map();
    const identities = new Set();
    const typeArguments = new Map();
    const constructors = new Map();
    const literals = new Map();
    const connect = (a, b) => {
        edges.get(a).add(b);
        edges.get(b).add(a);
    };
    const typeIds = new Set();
    const entry = sources[0];
    const refs = moduleRefs.get(entry);
    if (enableRawTypeId) {
        for (const stmt of entry.statements) {
            if (!(stmt instanceof VariableStatement))
                continue;
            for (const decl of stmt.declarations) {
                const call = decl.initializer;
                if (!(decl.flags & 2) || !(decl.flags & 8) ||
                    refs.get(decl.name.text)?.length !== 1 || !(call instanceof CallExpression) ||
                    !(call.expression instanceof IdentifierExpression) || call.expression.text !== "idof" ||
                    call.args.length || call.typeArguments?.length !== 1 || !vectorArray(call.typeArguments[0]))
                    continue;
                typeIds.add(call);
            }
        }
    }
    const publicSlots = enableRawTypeId && (refs.get("idof")?.length ?? 0) === typeIds.size
        ? publicBufferSlots(entry, typeIds) : new Set();
    for (const fn of functions) {
        const owner = owners.get(fn);
        const imports = linked?.get(fn);
        const publicBuffer = publicSlots.size > 0 &&
            (publicSlots.has(fn) || fn.signature.parameters.some(p => publicSlots.has(p)));
        if (!owner ||
            globalTargets.has(owner.internalPath + "/" + fn.name.text) ||
            (fn.flags & 2 && !imports && !publicBuffer) ||
            fn.decorators?.some((d) => d.decoratorKind !== DecoratorKind.Inline) ||
            (fn.typeParameters?.length && !genericIdentity(fn)))
            continue;
        const calls = [];
        const directCalls = (source, name, foreign, member) => {
            for (const [id, parent] of moduleRefs.get(source).get(name.text) ?? []) {
                if (id === name || id === foreign ||
                    (parent instanceof ImportDeclaration && id === parent.foreignName))
                    continue;
                if (member !== undefined) {
                    if (!(parent instanceof PropertyAccessExpression) || parent.expression !== id)
                        return false;
                    if (parent.property.text !== member)
                        continue;
                    const call = memberCalls.get(parent);
                    if (!call)
                        return false;
                    calls.push(call);
                    continue;
                }
                if (!(parent instanceof CallExpression) || parent.expression !== id)
                    return false;
                calls.push(parent);
            }
            return true;
        };
        if (!directCalls(owner, fn.name) ||
            imports?.some((i) => !directCalls(i.source, i.name, i.foreign, i.member)))
            continue;
        if (fn.typeParameters?.length) {
            for (const call of calls)
                if (call.args.length === 1 && (!call.typeArguments?.length ||
                    (call.typeArguments.length === 1 && vectorArray(call.typeArguments[0]))))
                    identities.add(call);
            continue;
        }
        if (vectorArray(fn.signature.returnType)) {
            edges.set(fn, new Set());
            if (imports)
                externalSlots.add(fn);
            for (const call of calls)
                results.set(call, fn);
        }
        for (const [index, param] of fn.signature.parameters.entries()) {
            if (!vectorArray(param.type) || param.initializer)
                continue;
            edges.set(param, new Set());
            if (imports)
                externalSlots.add(param);
            for (const call of calls) {
                const arg = call.args[index];
                if (arg)
                    inputs.set(arg, param);
                else
                    invalid.add(param);
            }
        }
    }
    if (publicSlots.size) {
        const [first, ...others] = publicSlots;
        if (edges.has(first) && others.every(slot => edges.has(slot))) {
            for (const slot of others)
                connect(first, slot);
        }
        else {
            for (const slot of publicSlots)
                invalid.add(slot);
        }
    }
    const packed = new Set();
    const elements = new Map();
    const staticCallsBySlot = new Map();
    const resolved = new Set();
    const inspectedCalls = new Set();
    for (const fn of functions) {
        const bindings = new Map();
        const refs = [];
        const assignments = [];
        const assignedNames = new Set();
        let nested = false;
        walk(fn, (node, parent) => {
            if (node instanceof FunctionDeclaration && node !== fn)
                nested = true;
            if (node instanceof BinaryExpression && node.operator === 101 &&
                node.left instanceof IdentifierExpression && parent instanceof ExpressionStatement)
                assignments.push(node);
            if (node instanceof VariableDeclaration ||
                node instanceof ParameterNode) {
                const list = bindings.get(node.name.text) ?? [];
                list.push(node);
                bindings.set(node.name.text, list);
            }
            if (node instanceof IdentifierExpression ||
                node instanceof CallExpression ||
                node instanceof NewExpression ||
                node instanceof ArrayLiteralExpression ||
                node instanceof TernaryExpression ||
                node instanceof ParenthesizedExpression ||
                node instanceof ReturnStatement)
                refs.push([node, parent]);
        });
        for (const list of bindings.values()) {
            for (const binding of list) {
                if (binding instanceof VariableDeclaration &&
                    (!binding.type || vectorArray(binding.type)) && binding.initializer) {
                    const source = origin(binding.initializer);
                    if ((vectorArray(binding.type) && source instanceof ArrayLiteralExpression) ||
                        vectorConstructor(source) || identities.has(source) || results.has(source) || source instanceof IdentifierExpression ||
                        source instanceof TernaryExpression || source instanceof ParenthesizedExpression) {
                        edges.set(binding, new Set());
                        inputs.set(binding.initializer, binding);
                    }
                }
                if (edges.has(binding) && (nested || list.length !== 1))
                    invalid.add(binding);
            }
        }
        for (const assignment of assignments) {
            const id = assignment.left;
            const list = bindings.get(id.text);
            if (list?.length !== 1 || !edges.has(list[0]))
                continue;
            inputs.set(assignment.right, list[0]);
            assignedNames.add(id);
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
        for (const [node, directParent] of refs) {
            if (assignedNames.has(node) || receivers.has(node))
                continue;
            let value = node;
            let parent = directParent;
            const staticCalls = [];
            const otherOperands = [];
            while (chained.has(value)) {
                [value, parent] = chained.get(value);
                if (value instanceof CallExpression) {
                    if (staticSlices.has(value) || staticConcats.has(value))
                        staticCalls.push(value);
                    const other = concatOperands.get(value);
                    if (other)
                        otherOperands.push(other);
                }
            }
            const registerOperands = (slot) => {
                if (staticCalls.length)
                    staticCallsBySlot.set(slot, [...(staticCallsBySlot.get(slot) ?? []), ...staticCalls]);
                for (const other of otherOperands)
                    inputs.set(other, slot);
            };
            const access = parent instanceof ElementAccessExpression && parent.expression === value
                ? parent
                : atCalls.get(value);
            if (native && access && node instanceof IdentifierExpression) {
                const list = bindings.get(node.text);
                if (list?.length === 1 && vectorArray(list[0].type))
                    packed.add(access);
            }
            const target = inputs.get(value);
            if (target)
                registerOperands(target);
            if (target && node instanceof CallExpression && identities.has(node)) {
                inputs.set(node.args[0], target);
                resolved.add(value);
                const type = node.typeArguments?.[0];
                if (type && vectorArray(type)) {
                    const list = typeArguments.get(target) ?? [];
                    list.push(type);
                    typeArguments.set(target, list);
                }
                continue;
            }
            if (target && (node instanceof TernaryExpression || node instanceof ParenthesizedExpression)) {
                if (node instanceof TernaryExpression) {
                    inputs.set(node.ifThen, target);
                    inputs.set(node.ifElse, target);
                }
                else
                    inputs.set(node.expression, target);
                resolved.add(value);
                continue;
            }
            if (target && node instanceof ArrayLiteralExpression && (target instanceof FunctionDeclaration || vectorArray(target.type))) {
                const rewrite = packedLiteral(directParent, node, alias);
                if (rewrite) {
                    const list = literals.get(target) ?? [];
                    list.push(() => {
                        rewrite();
                        changedSources?.add(node.range.source);
                    });
                    literals.set(target, list);
                    resolved.add(value);
                }
                continue;
            }
            if (target && vectorConstructor(node)) {
                const list = constructors.get(target) ?? [];
                list.push(node);
                constructors.set(target, list);
                resolved.add(value);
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
            if (!target)
                registerOperands(producer);
            if (target) {
                connect(producer, target);
                resolved.add(value);
            }
            else if (!atReceivers.has(value) && !safeUse(value, parent) &&
                !(node !== value && parent instanceof ExpressionStatement))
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
    const packedStaticCalls = new Set();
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
        if ((linked && !group.some((b) => externalSlots.has(b))) ||
            group.some((b) => invalid.has(b)) ||
            !group.some((b) => constructors.has(b) || literals.has(b) || publicSlots.has(b)))
            continue;
        if (typeIds.size && group.some(slot => publicSlots.has(slot))) {
            enableRawTypeId();
            for (const call of typeIds) {
                call.expression = Node.createPropertyAccessExpression(Node.createIdentifierExpression(alias, call.range), Node.createIdentifierExpression("vectorTypeId", call.range), call.range);
                call.typeArguments = null;
            }
        }
        for (const binding of group) {
            changedSources?.add(binding.range.source);
            for (const use of elements.get(binding) ?? [])
                packed.add(use);
            if (native)
                continue;
            for (const call of staticCallsBySlot.get(binding) ?? [])
                packedStaticCalls.add(call);
            for (const rewrite of literals.get(binding) ?? [])
                rewrite();
            for (const init of constructors.get(binding) ?? []) {
                changedSources?.add(init.range.source);
                init.typeName.identifier = Node.createIdentifierExpression(alias, init.typeName.range);
                init.typeArguments = null;
            }
            const type = binding instanceof FunctionDeclaration
                ? binding.signature.returnType
                : binding.type;
            for (const annotation of [type, ...(typeArguments.get(binding) ?? [])]) {
                if (!vectorArray(annotation))
                    continue;
                changedSources?.add(annotation.range.source);
                annotation.name.identifier = Node.createIdentifierExpression(alias, annotation.name.range);
                annotation.typeArguments = null;
            }
        }
        changed = true;
    }
    for (const call of packedStaticCalls) {
        const receiver = call.args.shift();
        call.expression = Node.createPropertyAccessExpression(receiver, Node.createIdentifierExpression(staticConcats.has(call) ? "concat" : "slice", call.range), call.range);
        call.typeArguments = null;
        changedSources?.add(call.range.source);
    }
    if ((changed || packed.size) &&
        process.env["AS_SIMD_PACKED_TRANSFERS"] !== "0")
        return (fuseArrayTransfers(statements, packed, alias, changedSources) || !native);
    return changed && !native;
}
