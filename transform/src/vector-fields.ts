import { fuseManagedFieldCalls } from "./managed-field-calls.js";
import binaryen from "assemblyscript/binaryen";
import { FieldAccessors } from "./field-copy.js";
import {
  Class,
  Element,
  Expression,
  Function as ASFunction,
  MethodDeclaration,
  Node,
  Program,
  PropertyPrototype,
} from "assemblyscript/dist/assemblyscript.js";

function accessor(
  fn: ASFunction,
  helper: string,
  offset: number,
  write: boolean,
): void {
  const proto = fn.prototype;
  const decl = proto.declaration as MethodDeclaration;
  const range = decl.range;
  const args: Expression[] = [
    Node.createThisExpression(range),
    Node.createIntegerLiteralExpression(i64_new(offset), range),
  ];
  if (write)
    args.push(
      Node.createIdentifierExpression(
        decl.signature.parameters[0].name.text,
        range,
      ),
    );
  const call = Node.createCallExpression(
    Node.createIdentifierExpression(helper, range),
    null,
    args,
    range,
  );
  const body = Node.createBlockStatement(
    [
      write
        ? Node.createExpressionStatement(call)
        : Node.createReturnStatement(call, range),
    ],
    range,
  );
  proto.declaration = Node.createMethodDeclaration(
    decl.name,
    decl.decorators,
    decl.flags,
    decl.typeParameters,
    decl.signature,
    body,
    range,
  );
}

// The fallback value is managed while it is in a Wasm local. Its two words
// inside a record are data. Remove only the compiler-generated visit for
// those offsets, before any Wasm optimizer can inline a visitor.
function physicalVisitors(
  program: Program,
  offsets: Map<string, Set<number>>,
): void {
  const module = program.module;
  const add = module.addFunction;
  module.addFunction = function (name, params, results, locals, body) {
    const packed = offsets.get(name);
    if (packed) {
      const remaining = new Set(packed);
      const root = binaryen.getExpressionInfo(body);
      const children =
        root.id === binaryen.BlockId
          ? (root as binaryen.BlockInfo).children
          : [body];
      const kept = children.filter((child) => {
        const call = binaryen.getExpressionInfo(child) as binaryen.CallInfo;
        if (
          call.id !== binaryen.CallId ||
          call.target !== program.visitInstance?.internalName
        )
          return true;
        const load = binaryen.getExpressionInfo(
          call.operands[0],
        ) as binaryen.LoadInfo;
        if (load.id !== binaryen.LoadId || !remaining.has(load.offset))
          return true;
        const receiver = binaryen.getExpressionInfo(
          load.ptr,
        ) as binaryen.LocalGetInfo;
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

/** Keep the native field widths and offsets for record fields. */
export function inlineVectorFields(
  program: Program,
  vectors: Map<Element, string>,
  accessors: FieldAccessors,
): void {
  const includeManaged = process.env["AS_SIMD_MANAGED_FIELDS"] !== "0";
  const visitors = new Map<string, Set<number>>();
  const examined = new WeakSet<Class>();
  const adjusted = new WeakSet<Class>();
  const vectorModule = (member: PropertyPrototype) => {
    const type = member.instance!.type;
    const cls = type.getClass();
    const zero = cls && !type.isNullableReference && vectors.get(cls.prototype);
    return zero ? zero.slice(0, zero.lastIndexOf("/") + 1) : undefined;
  };
  const apply = (cls: Class): void => {
    if (examined.has(cls) || (!includeManaged && !cls.type.isUnmanaged)) return;
    examined.add(cls);
    const base = cls.base;
    if (base) apply(base);
    const fields = [...(cls.prototype.instanceMembers?.keys() ?? [])]
      .map((name) => cls.getMember(name))
      .filter(
        (member): member is PropertyPrototype =>
          member instanceof PropertyPrototype &&
          member.parent === cls &&
          !!member.instance?.isField,
      );
    if (!(base && adjusted.has(base)) && !fields.some(vectorModule)) return;
    const packed = new Set<number>();
    let offset = base?.nextMemoryOffset ?? 0;
    for (const member of fields) {
      const field = member.instance!;
      const prefix = vectorModule(member);
      const size = prefix ? 16 : field.type.byteSize;
      const inherited = base?.getMember(member.name);
      if (
        inherited instanceof PropertyPrototype &&
        inherited.instance?.isField
      ) {
        field.memoryOffset = inherited.instance.memoryOffset;
      } else {
        offset = Math.ceil(offset / size) * size;
        field.memoryOffset = offset;
        offset += size;
      }
      if (prefix) {
        packed.add(field.memoryOffset);
        if (field.getterInstance)
          accessors.reads.set(
            field.getterInstance.internalName,
            field.memoryOffset,
          );
        if (field.setterInstance)
          accessors.writes.set(
            field.setterInstance.internalName,
            field.memoryOffset,
          );
        if (field.getterInstance)
          accessor(
            field.getterInstance,
            prefix + "readInlineField",
            field.memoryOffset,
            false,
          );
        if (field.setterInstance)
          accessor(
            field.setterInstance,
            prefix + "writeInlineField",
            field.memoryOffset,
            true,
          );
      }
    }
    cls.nextMemoryOffset = offset;
    adjusted.add(cls);
    if (cls.type.isManaged) {
      if (
        packed.size &&
        !(cls.isDeclaredInLibrary && cls.getMember("__visit"))
      ) {
        if (!visitors.size) {
          physicalVisitors(program, visitors);
          if (
            process.env["AS_SIMD_OPTIMIZE"] !== "0" &&
            process.env["AS_SIMD_FIELD_COPIES"] !== "0" &&
            process.env["AS_SIMD_MANAGED_FUSION"] !== "0" &&
            !program.options.isWasm64 &&
            !program.options.sharedMemory
          ) {
            const path = [...vectors.values()][0];
            fuseManagedFieldCalls(
              program,
              accessors,
              path.slice(0, path.lastIndexOf("/value/")) + "/portable-lanes/",
            );
          }
        }
        visitors.set(cls.internalName + "~visit", packed);
      }
      // A class with only inline vectors and scalar fields has no GC edges.
      // Preserve the compiler's conservative handling of custom visitors.
      if (
        (!base || base.isPointerfree) &&
        !cls.getMember("__visit") &&
        fields.every(
          (member) =>
            !member.instance!.type.isManaged || !!vectorModule(member),
        )
      ) {
        Object.defineProperty(cls, "isPointerfree", { value: true });
      }
    }
  };
  const resolve = program.resolver.resolveClass;
  const pending = new Set<Class>();
  let depth = 0;
  program.resolver.resolveClass = function (...args) {
    depth++;
    try {
      const cls = resolve.apply(this, args);
      if (cls && !examined.has(cls)) pending.add(cls);
      return cls;
    } finally {
      // Recursive member types can return a class before asc finishes layout.
      if (--depth === 0) {
        for (const cls of pending) apply(cls);
        pending.clear();
      }
    }
  };
}
