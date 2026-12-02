import { fuseManagedFieldCalls } from "./managed-field-calls.js";
import binaryen from "assemblyscript/binaryen";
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
function physicalVisitors(program, offsets) {
    const module = program.module;
    const add = module.addFunction;
    module.addFunction = function (name, params, results, locals, body) {
        const packed = offsets.get(name);
        if (packed) {
            const remaining = new Set(packed);
            const root = binaryen.getExpressionInfo(body);
            const children = root.id === binaryen.BlockId
                ? root.children
                : [body];
            const kept = children.filter((child) => {
                const call = binaryen.getExpressionInfo(child);
                if (call.id !== binaryen.CallId ||
                    call.target !== program.visitInstance?.internalName)
                    return true;
                const load = binaryen.getExpressionInfo(call.operands[0]);
                if (load.id !== binaryen.LoadId || !remaining.has(load.offset))
                    return true;
                const receiver = binaryen.getExpressionInfo(load.ptr);
                if (receiver.id !== binaryen.LocalGetId || receiver.index !== 0)
                    return true;
                remaining.delete(load.offset);
                return false;
            });
            if (remaining.size)
                throw Error("Unrecognized AssemblyScript field visitor: " + name);
            body = module.flatten(kept);
        }
        return add.call(this, name, params, results, locals, body);
    };
}
export function inlineVectorFields(program, vectors, accessors) {
    const includeManaged = process.env["AS_SIMD_MANAGED_FIELDS"] !== "0";
    const visitors = new Map();
    const examined = new WeakSet();
    const adjusted = new WeakSet();
    const vectorModule = (member) => {
        const type = member.instance.type;
        const cls = type.getClass();
        const zero = cls && !type.isNullableReference && vectors.get(cls.prototype);
        return zero ? zero.slice(0, zero.lastIndexOf("/") + 1) : undefined;
    };
    const apply = (cls) => {
        if (examined.has(cls) || (!includeManaged && !cls.type.isUnmanaged))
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
        const packed = new Set();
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
                packed.add(field.memoryOffset);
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
        if (cls.type.isManaged) {
            if (packed.size &&
                !(cls.isDeclaredInLibrary && cls.getMember("__visit"))) {
                if (!visitors.size) {
                    physicalVisitors(program, visitors);
                    if (process.env["AS_SIMD_OPTIMIZE"] !== "0" &&
                        process.env["AS_SIMD_FIELD_COPIES"] !== "0" &&
                        process.env["AS_SIMD_MANAGED_FUSION"] !== "0" &&
                        !program.options.isWasm64 &&
                        !program.options.sharedMemory) {
                        const path = [...vectors.values()][0];
                        fuseManagedFieldCalls(program, accessors, path.slice(0, path.lastIndexOf("/value/")) + "/portable-lanes/");
                    }
                }
                visitors.set(cls.internalName + "~visit", packed);
            }
            if ((!base || base.isPointerfree) &&
                !cls.getMember("__visit") &&
                fields.every((member) => !member.instance.type.isManaged || !!vectorModule(member))) {
                Object.defineProperty(cls, "isPointerfree", { value: true });
            }
        }
    };
    const resolve = program.resolver.resolveClass;
    const pending = new Set();
    let depth = 0;
    program.resolver.resolveClass = function (...args) {
        depth++;
        try {
            const cls = resolve.apply(this, args);
            if (cls && !examined.has(cls))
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
