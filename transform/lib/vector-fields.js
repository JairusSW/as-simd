import { Node, PropertyPrototype, } from "assemblyscript/dist/assemblyscript.js";
function accessor(fn, helper, offset, write) {
    const proto = fn.prototype;
    const decl = proto.declaration;
    const range = decl.range;
    const args = [
        Node.createThisExpression(range),
        Node.createIntegerLiteralExpression(i64_new(offset), range),
    ];
    if (write)
        args.push(Node.createIdentifierExpression(decl.signature.parameters[0].name.text, range));
    const call = Node.createCallExpression(Node.createIdentifierExpression(helper, range), null, args, range);
    const body = Node.createBlockStatement([
        write
            ? Node.createExpressionStatement(call)
            : Node.createReturnStatement(call, range),
    ], range);
    proto.declaration = Node.createMethodDeclaration(decl.name, decl.decorators, decl.flags, decl.typeParameters, decl.signature, body, range);
}
export function inlineVectorFields(program, vectors, accessors) {
    const examined = new WeakSet();
    const adjusted = new WeakSet();
    const vectorModule = (member) => {
        const type = member.instance.type;
        const cls = type.getClass();
        const zero = cls && !type.isNullableReference && vectors.get(cls.prototype);
        return zero ? zero.slice(0, zero.lastIndexOf("/") + 1) : undefined;
    };
    const apply = (cls) => {
        if (examined.has(cls) || !cls.type.isUnmanaged)
            return;
        examined.add(cls);
        const base = cls.base;
        if (base)
            apply(base);
        const fields = [...(cls.prototype.instanceMembers?.keys() ?? [])]
            .map((name) => cls.getMember(name))
            .filter((member) => member instanceof PropertyPrototype &&
            member.parent === cls &&
            !!member.instance?.isField);
        if (!(base && adjusted.has(base)) && !fields.some(vectorModule))
            return;
        let offset = base?.nextMemoryOffset ?? 0;
        for (const member of fields) {
            const field = member.instance;
            const prefix = vectorModule(member);
            const size = prefix ? 16 : field.type.byteSize;
            const inherited = base?.getMember(member.name);
            if (inherited instanceof PropertyPrototype &&
                inherited.instance?.isField) {
                field.memoryOffset = inherited.instance.memoryOffset;
            }
            else {
                offset = Math.ceil(offset / size) * size;
                field.memoryOffset = offset;
                offset += size;
            }
            if (prefix) {
                if (field.getterInstance)
                    accessors.reads.set(field.getterInstance.internalName, field.memoryOffset);
                if (field.setterInstance)
                    accessors.writes.set(field.setterInstance.internalName, field.memoryOffset);
                if (field.getterInstance)
                    accessor(field.getterInstance, prefix + "readInlineField", field.memoryOffset, false);
                if (field.setterInstance)
                    accessor(field.setterInstance, prefix + "writeInlineField", field.memoryOffset, true);
            }
        }
        cls.nextMemoryOffset = offset;
        adjusted.add(cls);
    };
    const resolve = program.resolver.resolveClass;
    const pending = new Set();
    let depth = 0;
    program.resolver.resolveClass = function (...args) {
        depth++;
        try {
            const cls = resolve.apply(this, args);
            if (cls?.type.isUnmanaged && !examined.has(cls))
                pending.add(cls);
            return cls;
        }
        finally {
            if (--depth === 0) {
                for (const cls of pending)
                    apply(cls);
                pending.clear();
            }
        }
    };
}
