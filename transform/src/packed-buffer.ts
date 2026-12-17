import {
  ArrayLiteralExpression,
  BinaryExpression,
  BlockStatement,
  CallExpression,
  CommonFlags,
  DeclarationStatement,
  DecoratorKind,
  ElementAccessExpression,
  Expression,
  ExpressionStatement,
  FloatLiteralExpression,
  FunctionDeclaration,
  IdentifierExpression,
  ExportStatement,
  ImportStatement,
  ImportDeclaration,
  IntegerLiteralExpression,
  NamedTypeNode,
  NamespaceDeclaration,
  NewExpression,
  Node,
  OmittedExpression,
  ParameterNode,
  ParenthesizedExpression,
  PropertyAccessExpression,
  ReturnStatement,
  Source,
  SourceKind,
  TernaryExpression,
  TypeDeclaration,
  TypeParameterNode,
  Token,
  VariableDeclaration,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { walk, simpleType } from "./source-tree.js";

type Binding = VariableDeclaration | ParameterNode;
type Slot = Binding | FunctionDeclaration;

// A type alias has no separate storage or runtime identity. Resolve only
// non-generic module aliases, and exclude names shadowed by other declarations.
type BufferAliases = { lanes: Set<string>; arrays: Set<string>; shadowed: WeakSet<Node> };
const aliasesBySource = new WeakMap<Source, BufferAliases>();
function bufferAliases(source: Source): BufferAliases {
  const cached = aliasesBySource.get(source);
  if (cached) return cached;
  const lanes = new Set(["v128"]);
  const arrays = new Set<string>();
  const shadowed = new WeakSet<Node>();
  const aliases = { lanes, arrays, shadowed };
  aliasesBySource.set(source, aliases);
  const defs = source.statements.filter((s): s is TypeDeclaration =>
    s instanceof TypeDeclaration && !s.typeParameters?.length);
  if (!defs.length) return aliases;
  let size = 0;
  while (size !== lanes.size + arrays.size) {
    size = lanes.size + arrays.size;
    for (const def of defs) {
      const t = def.type, name = def.name.text;
      if (!(t instanceof NamedTypeNode) || t.name.next || t.isNullable) continue;
      const ref = t.name.identifier.text;
      if (!t.typeArguments?.length) {
        if (lanes.has(ref)) lanes.add(name);
        if (arrays.has(ref)) arrays.add(name);
      } else if (ref === "StaticArray" && t.typeArguments.length === 1 &&
                 isLane(t.typeArguments[0], lanes)) arrays.add(name);
    }
  }
  if (lanes.size === 1 && !arrays.size) return aliases;
  for (const statement of source.statements) walk(statement, (node, parent) => {
    if (!parent || !(node instanceof TypeParameterNode ||
        (node instanceof DeclarationStatement &&
         (parent instanceof NamespaceDeclaration || parent instanceof BlockStatement)))) return;
    const name = node.name.text;
    if (!lanes.has(name) && !arrays.has(name)) return;
    walk(parent, use => {
      if (use instanceof NamedTypeNode && use.name.identifier.text === name) shadowed.add(use);
    });
  });
  return aliases;
}

function isLane(type: Node, names: Set<string>): boolean {
  return type instanceof NamedTypeNode && !type.name.next && !type.isNullable &&
    !type.typeArguments?.length && names.has(type.name.identifier.text);
}

function vectorArray(type: Node | null): type is NamedTypeNode {
  if (!(type instanceof NamedTypeNode) || type.name.next || type.isNullable) return false;
  const name = type.name.identifier.text;
  const aliases = bufferAliases(type.range.source);
  if (!type.typeArguments?.length) return !aliases.shadowed.has(type) && aliases.arrays.has(name);
  return name === "StaticArray" && type.typeArguments.length === 1 &&
    !aliases.shadowed.has(type.typeArguments[0]) && isLane(type.typeArguments[0], aliases.lanes);
}

function vectorConstructor(init: Node): init is NewExpression {
  if (!(init instanceof NewExpression) || init.typeName.identifier.text !== "StaticArray" ||
      init.typeName.next || init.typeArguments?.length !== 1) return false;
  const aliases = bufferAliases(init.range.source);
  const element = init.typeArguments[0];
  return !aliases.shadowed.has(element) && isLane(element, aliases.lanes);
}

// A one-argument identity leaves the array reference and its storage untouched.
// Keep the call itself so explicit and inferred instantiations retain their types.
function genericIdentity(fn: FunctionDeclaration): boolean {
  const type = fn.typeParameters?.[0];
  const param = fn.signature.parameters[0];
  if (fn.typeParameters?.length !== 1 || !type || type.extendsType || type.defaultType ||
      fn.signature.parameters.length !== 1 || param.initializer ||
      !simpleType(fn.signature.returnType, type.name.text) || !simpleType(param.type, type.name.text) ||
      !(fn.body instanceof BlockStatement) || fn.body.statements.length !== 1) return false;
  const ret = fn.body.statements[0];
  return ret instanceof ReturnStatement && ret.value instanceof IdentifierExpression &&
    ret.value.text === param.name.text;
}

function safeUse(id: Node, parent: Node | null): boolean {
  return (
    (parent instanceof ElementAccessExpression && parent.expression === id) ||
    (parent instanceof PropertyAccessExpression &&
      parent.expression === id &&
      parent.property.text === "length") ||
    (parent instanceof CallExpression &&
      parent.args.length === 1 &&
      parent.args[0] === id &&
      parent.expression instanceof IdentifierExpression &&
      parent.expression.text === "changetype" &&
      parent.typeArguments?.length === 1 &&
      simpleType(parent.typeArguments[0], "usize"))
  );
}

function mayInferDynamicArray(value: Expression): boolean {
  if (value instanceof ArrayLiteralExpression) return true;
  if (value instanceof ParenthesizedExpression) return mayInferDynamicArray(value.expression);
  return value instanceof TernaryExpression &&
    (mayInferDynamicArray(value.ifThen) || mayInferDynamicArray(value.ifElse));
}

function vectorCall(
  expr: Expression,
  name: string,
  arity: number,
): expr is CallExpression {
  return (
    expr instanceof CallExpression &&
    !expr.typeArguments?.length &&
    expr.args.length === arity &&
    expr.expression instanceof PropertyAccessExpression &&
    expr.expression.property.text === name &&
    expr.expression.expression instanceof IdentifierExpression &&
    expr.expression.expression.text === "v128"
  );
}

function fuseArrayTransfers(
  statements: ExpressionStatement[],
  packed: Set<Node>,
  alias: string,
  changedSources?: Set<Source>,
): boolean {
  let changed = false;
  for (const stmt of statements) {
    const expr = stmt.expression;
    let method: string, args: Expression[];
    if (
      expr instanceof BinaryExpression &&
      expr.operator === Token.Equals &&
      expr.left instanceof ElementAccessExpression &&
      packed.has(expr.left) &&
      vectorCall(expr.right, "load", 1)
    ) {
      method = "copyFrom";
      args = [
        expr.left.expression,
        expr.left.elementExpression,
        expr.right.args[0],
      ];
    } else if (
      vectorCall(expr, "store", 2) &&
      expr.args[1] instanceof ElementAccessExpression &&
      packed.has(expr.args[1])
    ) {
      method = "copyTo";
      const element = expr.args[1];
      args = [expr.args[0], element.expression, element.elementExpression];
    } else if (
      vectorCall(expr, "store", 2) &&
      expr.args[1] instanceof CallExpression &&
      packed.has(expr.args[1]) &&
      expr.args[1].expression instanceof PropertyAccessExpression
    ) {
      const at = expr.args[1];
      method = "copyAtTo";
      args = [
        expr.args[0],
        (at.expression as PropertyAccessExpression).expression,
        at.args[0],
      ];
    } else continue;
    const id = (s: string) => Node.createIdentifierExpression(s, expr.range);
    changed = true;
    changedSources?.add(stmt.range.source);
    stmt.expression = Node.createCallExpression(
      Node.createPropertyAccessExpression(id(alias), id(method), expr.range),
      null,
      args,
      expr.range,
    );
  }
  return changed;
}

/** Lower connected local aliases, private parameters and return types together.
 * An unknown caller or escaping value keeps the group's original array ABI. */
export function lowerPackedBuffers(
  source: Source,
  alias: string,
  globalTargets: Set<string>,
  native = false,
  enableRawTypeId?: () => void,
): boolean {
  return lowerGroups([source], alias, native, globalTargets, undefined, undefined, enableRawTypeId);
}

type ImportedUse = {
  source: Source;
  name: IdentifierExpression;
  foreign?: IdentifierExpression;
  member?: string;
};

/** Only module-private symbols with fully resolved consumers can
 * change ABI. Check all importers, including files that never mention v128. */
export function lowerImportedBuffers(
  sources: Source[],
  allSources: Source[],
  alias: string,
  globalTargets: Set<string>,
): Set<Source> {
  const linked = new Map<FunctionDeclaration, ImportedUse[]>();
  const participants = new Set<Source>();
  const changed = new Set<Source>();
  const eligible = new Set(sources);
  type Incoming = { owner: Source; stmt: ImportStatement | ExportStatement };
  const incoming = new Map<string, Incoming[]>();
  const parsedPaths = new Set(allSources.map(source => source.internalPath));
  for (const owner of allSources) {
    for (const stmt of owner.statements) {
      if (
        !(stmt instanceof ImportStatement || stmt instanceof ExportStatement) ||
        !stmt.internalPath
      )
        continue;
      // ASC keeps the requested module path in the import even when it
      // loaded a directory index. A same-named source file takes precedence.
      const requested = stmt.internalPath;
      const target = !parsedPaths.has(requested) && parsedPaths.has(requested + "/index")
        ? requested + "/index" : requested;
      const uses = incoming.get(target) ?? [];
      uses.push({ owner, stmt });
      incoming.set(target, uses);
    }
  }
  for (const source of sources) {
    if (
      source.sourceKind !== SourceKind.User ||
      !source.text.includes("StaticArray")
    )
      continue;
    const providers = source.statements.filter(
      (s): s is FunctionDeclaration =>
        s instanceof FunctionDeclaration &&
        !!(s.flags & CommonFlags.Export) &&
        (vectorArray(s.signature.returnType) ||
          s.signature.parameters.some((p) => vectorArray(p.type))),
    );
    if (!providers.length) continue;
    for (const fn of providers) {
      const uses: ImportedUse[] = [];
      const pending = [{ path: source.internalPath, name: fn.name.text }];
      const seen = new Set<string>();
      let opaque = false;
      while (pending.length && !opaque) {
        const { path, name } = pending.pop()!;
        const symbol = path + "/" + name;
        if (seen.has(symbol)) continue;
        seen.add(symbol);
        if (globalTargets.has(symbol)) {
          opaque = true;
          break;
        }
        for (const { owner, stmt } of incoming.get(path) ?? []) {
          if (stmt instanceof ImportStatement && stmt.declarations) {
            for (const decl of stmt.declarations) {
              if (decl.foreignName.text !== name) continue;
              if (!eligible.has(owner)) {
                opaque = true;
                break;
              }
              uses.push({ source: owner, name: decl.name, foreign: decl.foreignName });
            }
          } else if (stmt instanceof ImportStatement && stmt.namespaceName && eligible.has(owner)) {
            uses.push({ source: owner, name: stmt.namespaceName, member: name });
          } else if (stmt instanceof ExportStatement) {
            const aliases = stmt.members
              ? stmt.members.filter(m => m.localName.text === name).map(m => m.exportedName.text)
              : name === "default" ? [] : [name];
            if (!aliases.length) continue;
            // A single star forwards the original name without shadowing.
            if (!eligible.has(owner) || owner.sourceKind !== SourceKind.User ||
                (!stmt.members && owner.statements.length !== 1)) {
              opaque = true;
              break;
            }
            for (const alias of aliases)
              pending.push({ path: owner.internalPath, name: alias });
          } else {
            // The importing source or binding is outside the analyzed set.
            opaque = true;
            break;
          }
        }
      }
      if (opaque || !uses.length) continue;
      linked.set(fn, uses);
      participants.add(source);
      for (const use of uses) participants.add(use.source);
    }
  }
  if (linked.size)
    lowerGroups(
      [...participants],
      alias,
      false,
      globalTargets,
      linked,
      changed,
    );
  return changed;
}

// A raw Wasm caller can pair any producer with any consumer. Only change
// the ABI when every exported buffer signature is visible and understood.
function publicBufferSlots(source: Source, typeIds: Set<CallExpression>): Set<Slot> {
  const slots = new Set<Slot>();
  const scalar = /^(?:void|bool|[iu](?:8|16|32|64|size)|f(?:32|64))$/;
  for (const stmt of source.statements) {
    if (stmt instanceof TypeDeclaration && !scalar.test(stmt.name.text)) continue;
    // Literal numeric constants can be exported alongside a buffer without
    // exposing another allocation or observing a buffer's runtime type.
    if (stmt instanceof VariableStatement && !stmt.decorators?.length &&
        stmt.declarations.every(decl =>
          (decl.flags & CommonFlags.Const) && !scalar.test(decl.name.text) &&
          (decl.initializer instanceof IntegerLiteralExpression ||
           decl.initializer instanceof FloatLiteralExpression ||
           (decl.initializer instanceof CallExpression && typeIds.has(decl.initializer))) &&
          (!decl.type || (decl.type instanceof NamedTypeNode && !decl.type.name.next &&
            !decl.type.isNullable && !decl.type.typeArguments?.length &&
            scalar.test(decl.type.name.identifier.text))))) continue;
    if (stmt instanceof ImportStatement) {
      if (stmt.declarations?.some(d => scalar.test(d.name.text))) return new Set();
      continue;
    }
    if (!(stmt instanceof FunctionDeclaration)) return new Set();
    if (!(stmt.flags & CommonFlags.Export)) continue;
    const sig = stmt.signature;
    for (const type of [sig.returnType, ...sig.parameters.map(p => p.type)]) {
      if (vectorArray(type)) continue;
      if (!(type instanceof NamedTypeNode) || type.name.next ||
          type.typeArguments?.length || !scalar.test(type.name.identifier.text)) return new Set();
    }
    if (vectorArray(sig.returnType)) slots.add(stmt);
    for (const param of sig.parameters)
      if (vectorArray(param.type)) slots.add(param);
  }
  return slots;
}

// Literal expressions receive their element type from their surrounding slot.
function packedLiteral(parent: Node | null, literal: ArrayLiteralExpression, alias: string): (() => void) | null {
  const range = literal.range;
  const id = (name: string) => Node.createIdentifierExpression(name, range);
  const wrap = (): Expression => {
    const elements = literal.elementExpressions;
    const integer = (n: number) => Node.createIntegerLiteralExpression(i64_new(n), range);
    // Keep the generated AST shallow for large literals. Small literals write
    // directly into the result in source order without a temporary array.
    if (elements.length > 16)
      return Node.createCallExpression(
        Node.createPropertyAccessExpression(id(alias), id("fromLiteral"), range),
        null, [literal], range,
      );
    let buffer: Expression = Node.createNewExpression(
      Node.createSimpleTypeName(alias, range), null, [integer(elements.length)], range,
    );
    for (const [i, element] of elements.entries()) {
      if (!element || element instanceof OmittedExpression) continue;
      buffer = Node.createCallExpression(
        Node.createPropertyAccessExpression(buffer, id("initialize"), range),
        null, [integer(i), element], range,
      );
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
    if (index >= 0) return () => { parent.args[index] = wrap(); };
  }
  return null;
}

function lowerGroups(
  sources: Source[],
  alias: string,
  native: boolean,
  globalTargets: Set<string>,
  linked?: Map<FunctionDeclaration, ImportedUse[]>,
  changedSources?: Set<Source>,
  enableRawTypeId?: () => void,
): boolean {
  const reserved = new Set(["StaticArray", "v128", "changetype", "usize"]);
  if (enableRawTypeId) reserved.add("idof");
  const functions: FunctionDeclaration[] = [];
  const statements: ExpressionStatement[] = [];
  const packedMethods = process.env["AS_SIMD_PACKED_METHODS"] !== "0";
  const packedConcats = process.env["AS_SIMD_PACKED_CONCAT"] !== "0";
  const atReceivers = new Set<Node>();
  const chained = new Map<Node, [CallExpression, Node | null]>();
  const receivers = new Map<Node, Node>();
  const staticSlices = new Set<CallExpression>();
  const staticConcats = new Set<CallExpression>();
  const concatOperands = new Map<CallExpression, Expression>();
  function origin(value: Node): Node {
    while (receivers.has(value)) value = receivers.get(value)!;
    return value;
  }
  const atCalls = new Map<Node, CallExpression>();
  type Refs = Map<string, [IdentifierExpression, Node | null][]>;
  const moduleRefs = new Map<Source, Refs>();
  const memberCalls = new Map<Node, CallExpression>();
  const owners = new Map<FunctionDeclaration, Source>();
  const externalSlots = new Set<Node>();
  let shadowed = false;
  for (const source of sources) {
    const identifiers: Refs = new Map();
    moduleRefs.set(source, identifiers);
    for (const statement of source.statements) {
      if (statement instanceof FunctionDeclaration)
        owners.set(statement, source);
      walk(statement, (node, parent) => {
        if (node instanceof ExpressionStatement) statements.push(node);
        if (linked && node instanceof PropertyAccessExpression && parent instanceof CallExpression &&
            parent.expression === node) memberCalls.set(node, parent);
        if (
          packedMethods &&
          node instanceof CallExpression &&
          node.expression instanceof PropertyAccessExpression
        ) {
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
          } else if (packedConcats && method === "concat" && argc === 1 &&
                (!node.typeArguments?.length && !mayInferDynamicArray(node.args[0]) ||
                (node.typeArguments?.length === 1 && vectorArray(node.typeArguments[0])))) {
            concatOperands.set(node, node.args[0]);
            chained.set(receiver, [node, parent]);
            receivers.set(node, receiver);
          } else if (receiver instanceof IdentifierExpression && receiver.text === "StaticArray" &&
              method === "slice" && argc >= 1 && argc <= 3 && (!node.typeArguments?.length ||
                (node.typeArguments.length === 1 && isLane(node.typeArguments[0], bufferAliases(source).lanes) &&
                 !bufferAliases(source).shadowed.has(node.typeArguments[0])))) {
            staticSlices.add(node);
            chained.set(node.args[0], [node, parent]);
            receivers.set(node, node.args[0]);
          } else if (!node.typeArguments?.length && method === "at" && argc === 1) {
            atReceivers.add(receiver);
            if (process.env["AS_SIMD_PACKED_AT"] !== "0") atCalls.set(receiver, node);
          } else if ((!node.typeArguments?.length && (
            (method === "fill" && argc >= 1 && argc <= 3) ||
            (method === "reverse" && argc === 0) ||
            (method === "copyWithin" && argc >= 2 && argc <= 3)
          )) || (method === "slice" && argc <= 2 && node.typeArguments?.length === 1 &&
                vectorArray(node.typeArguments[0]))) {
            // The result has the receiver's element layout. slice allocates
            // fresh storage. The other three methods return the receiver.
            chained.set(receiver, [node, parent]);
            receivers.set(node, receiver);
          }
        }
        if (node instanceof FunctionDeclaration && node.body)
          functions.push(node);
        if (
          node instanceof DeclarationStatement ||
          node instanceof ParameterNode
        )
          shadowed ||= reserved.has(node.name.text);
        if (node instanceof ImportStatement && node.namespaceName)
          shadowed ||= reserved.has(node.namespaceName.text);
        const params = (node as FunctionDeclaration).typeParameters;
        if (params?.some((p) => reserved.has(p.name.text))) shadowed = true;
        if (node instanceof IdentifierExpression) {
          const refs = identifiers.get(node.text) ?? [];
          refs.push([node, parent]);
          identifiers.set(node.text, refs);
        }
      });
    }
  }
  if (shadowed) return false;

  const edges = new Map<Slot, Set<Slot>>();
  const invalid = new Set<Slot>();
  const inputs = new Map<Node, Slot>();
  const results = new Map<Node, FunctionDeclaration>();
  const identities = new Set<Node>();
  const typeArguments = new Map<Slot, NamedTypeNode[]>();
  const constructors = new Map<Slot, NewExpression[]>();
  const literals = new Map<Slot, (() => void)[]>();
  const connect = (a: Slot, b: Slot) => {
    edges.get(a)!.add(b);
    edges.get(b)!.add(a);
  };
  const typeIds = new Set<CallExpression>();
  const entry = sources[0];
  const refs = moduleRefs.get(entry)!;
  if (enableRawTypeId) {
    for (const stmt of entry.statements) {
      if (!(stmt instanceof VariableStatement)) continue;
      for (const decl of stmt.declarations) {
        const call = decl.initializer;
        if (!(decl.flags & CommonFlags.Export) || !(decl.flags & CommonFlags.Const) ||
            refs.get(decl.name.text)?.length !== 1 || !(call instanceof CallExpression) ||
            !(call.expression instanceof IdentifierExpression) || call.expression.text !== "idof" ||
            call.args.length || call.typeArguments?.length !== 1 || !vectorArray(call.typeArguments[0])) continue;
        typeIds.add(call);
      }
    }
  }
  // Only change an observable type ID together with every public buffer.
  // Unrecognized type-ID uses retain the module's existing allocation ABI.
  const publicSlots = enableRawTypeId && (refs.get("idof")?.length ?? 0) === typeIds.size
    ? publicBufferSlots(entry, typeIds) : new Set<Slot>();
  for (const fn of functions) {
    const owner = owners.get(fn);
    const imports = linked?.get(fn);
    const publicBuffer = publicSlots.size > 0 &&
      (publicSlots.has(fn) || fn.signature.parameters.some(p => publicSlots.has(p)));
    if (
      !owner ||
      globalTargets.has(owner.internalPath + "/" + fn.name.text) ||
      (fn.flags & CommonFlags.Export && !imports && !publicBuffer) ||
      fn.decorators?.some((d) => d.decoratorKind !== DecoratorKind.Inline) ||
      (fn.typeParameters?.length && !genericIdentity(fn))
    )
      continue;
    const calls: CallExpression[] = [];
    const directCalls = (
      source: Source,
      name: IdentifierExpression,
      foreign?: IdentifierExpression,
      member?: string,
    ) => {
      for (const [id, parent] of moduleRefs.get(source)!.get(name.text) ?? []) {
        if (id === name || id === foreign ||
            (parent instanceof ImportDeclaration && id === parent.foreignName)) continue;
        if (member !== undefined) {
          if (!(parent instanceof PropertyAccessExpression) || parent.expression !== id)
            return false;
          if (parent.property.text !== member) continue;
          const call = memberCalls.get(parent);
          if (!call) return false;
          calls.push(call);
          continue;
        }
        if (!(parent instanceof CallExpression) || parent.expression !== id)
          return false;
        calls.push(parent);
      }
      return true;
    };
    if (
      !directCalls(owner, fn.name) ||
      imports?.some((i) => !directCalls(i.source, i.name, i.foreign, i.member))
    )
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
      if (imports) externalSlots.add(fn);
      for (const call of calls) results.set(call, fn);
    }
    for (const [index, param] of fn.signature.parameters.entries()) {
      if (!vectorArray(param.type) || param.initializer) continue;
      edges.set(param, new Set());
      if (imports) externalSlots.add(param);
      for (const call of calls) {
        const arg = call.args[index];
        if (arg) inputs.set(arg, param);
        else invalid.add(param);
      }
    }
  }

  if (publicSlots.size) {
    const [first, ...others] = publicSlots;
    if (edges.has(first) && others.every(slot => edges.has(slot))) {
      for (const slot of others) connect(first, slot);
    } else {
      for (const slot of publicSlots) invalid.add(slot);
    }
  }

  const packed = new Set<Node>();
  const elements = new Map<Slot, Node[]>();
  const staticCallsBySlot = new Map<Slot, CallExpression[]>();
  const resolved = new Set<Node>();
  const inspectedCalls = new Set<Node>();
  for (const fn of functions) {
    const bindings = new Map<string, Binding[]>();
    const refs: [Node, Node | null][] = [];
    const assignments: BinaryExpression[] = [];
    const assignedNames = new Set<Node>();
    let nested = false;
    walk(fn, (node, parent) => {
      if (node instanceof FunctionDeclaration && node !== fn) nested = true;
      if (node instanceof BinaryExpression && node.operator === Token.Equals &&
          node.left instanceof IdentifierExpression && parent instanceof ExpressionStatement)
        assignments.push(node);
      if (
        node instanceof VariableDeclaration ||
        node instanceof ParameterNode
      ) {
        const list = bindings.get(node.name.text) ?? [];
        list.push(node);
        bindings.set(node.name.text, list);
      }
      if (
        node instanceof IdentifierExpression ||
        node instanceof CallExpression ||
        node instanceof NewExpression ||
        node instanceof ArrayLiteralExpression ||
        node instanceof TernaryExpression ||
        node instanceof ParenthesizedExpression ||
        node instanceof ReturnStatement
      )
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
    // Only treat a standalone assignment as a binding edge. If its value is
    // consumed by another expression, the usual escape check applies.
    for (const assignment of assignments) {
      const id = assignment.left as IdentifierExpression;
      const list = bindings.get(id.text);
      if (list?.length !== 1 || !edges.has(list[0])) continue;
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
      if (assignedNames.has(node) || receivers.has(node)) continue; // Account for the entire chain at its receiver.
      let value = node;
      let parent = directParent;
      const staticCalls: CallExpression[] = [];
      const otherOperands: Expression[] = [];
      while (chained.has(value)) {
        [value, parent] = chained.get(value)!;
        if (value instanceof CallExpression) {
          if (staticSlices.has(value) || staticConcats.has(value)) staticCalls.push(value);
          const other = concatOperands.get(value);
          if (other) otherOperands.push(other);
        }
      }
      const registerOperands = (slot: Slot) => {
        if (staticCalls.length)
          staticCallsBySlot.set(slot, [...(staticCallsBySlot.get(slot) ?? []), ...staticCalls]);
        // The receiver appears before the second operand in the AST.
        // Link both sources to the same allocation layout before visiting it.
        for (const other of otherOperands) inputs.set(other, slot);
      };
      // Native vector arrays always use inline 16-byte elements, including
      // parameters whose allocation site belongs to another module.
      const access =
        parent instanceof ElementAccessExpression && parent.expression === value
          ? parent
          : atCalls.get(value);
      if (native && access && node instanceof IdentifierExpression) {
        const list = bindings.get(node.text);
        if (list?.length === 1 && vectorArray(list[0].type)) packed.add(access);
      }
      const target = inputs.get(value);
      if (target) registerOperands(target);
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
        // Preorder traversal visits each possible value after its destination.
        // All branches must resolve before the group may change representation.
        if (node instanceof TernaryExpression) {
          inputs.set(node.ifThen, target);
          inputs.set(node.ifElse, target);
        } else inputs.set(node.expression, target);
        resolved.add(value);
        continue;
      }
      if (target && node instanceof ArrayLiteralExpression && (
        target instanceof FunctionDeclaration || vectorArray(target.type)
      )) {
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
      let producer: Slot | undefined = results.get(node);
      if (producer) inspectedCalls.add(node);
      if (node instanceof IdentifierExpression) {
        const list = bindings.get(node.text);
        if (list?.length === 1 && list[0].name !== node && edges.has(list[0]))
          producer = list[0];
      }
      if (!producer) continue;
      if (!target) registerOperands(producer);
      if (target) {
        connect(producer, target);
        resolved.add(value);
      } else if (!atReceivers.has(value) && !safeUse(value, parent) &&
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
    if (!resolved.has(arg)) invalid.add(target);
  for (const [call, fn] of results)
    if (!inspectedCalls.has(call)) invalid.add(fn);

  const seen = new Set<Slot>();
  let changed = false;
  const packedStaticCalls = new Set<CallExpression>();
  for (const start of edges.keys()) {
    if (seen.has(start)) continue;
    const group: Slot[] = [start];
    seen.add(start);
    for (const binding of group)
      for (const other of edges.get(binding)!) {
        if (!seen.has(other)) {
          seen.add(other);
          group.push(other);
        }
      }
    if (
      (linked && !group.some((b) => externalSlots.has(b))) ||
      group.some((b) => invalid.has(b)) ||
      !group.some((b) => constructors.has(b) || literals.has(b) || publicSlots.has(b))
    )
      continue;
    if (typeIds.size && group.some(slot => publicSlots.has(slot))) {
      enableRawTypeId!();
      for (const call of typeIds) {
        call.expression = Node.createPropertyAccessExpression(
          Node.createIdentifierExpression(alias, call.range),
          Node.createIdentifierExpression("vectorTypeId", call.range), call.range);
        call.typeArguments = null;
      }
    }
    for (const binding of group) {
      changedSources?.add(binding.range.source);
      for (const use of elements.get(binding) ?? []) packed.add(use);
      if (native) continue;
      for (const call of staticCallsBySlot.get(binding) ?? []) packedStaticCalls.add(call);
      for (const rewrite of literals.get(binding) ?? []) rewrite();
      for (const init of constructors.get(binding) ?? []) {
        changedSources?.add(init.range.source);
        init.typeName.identifier = Node.createIdentifierExpression(
          alias,
          init.typeName.range,
        );
        init.typeArguments = null;
      }
      const type =
        binding instanceof FunctionDeclaration
          ? binding.signature.returnType
          : binding.type;
      for (const annotation of [type, ...(typeArguments.get(binding) ?? [])]) {
        if (!vectorArray(annotation)) continue;
        changedSources?.add(annotation.range.source);
        annotation.name.identifier = Node.createIdentifierExpression(
          alias,
          annotation.name.range,
        );
        annotation.typeArguments = null;
      }
    }
    changed = true;
  }
  // Convert static calls after literal operands have been replaced in their
  // original argument slots. Moving the receiver preserves evaluation order.
  for (const call of packedStaticCalls) {
    const receiver = call.args.shift()!;
    call.expression = Node.createPropertyAccessExpression(receiver,
      Node.createIdentifierExpression(staticConcats.has(call) ? "concat" : "slice", call.range), call.range);
    call.typeArguments = null;
    changedSources?.add(call.range.source);
  }
  if (
    (changed || packed.size) &&
    process.env["AS_SIMD_PACKED_TRANSFERS"] !== "0"
  )
    return (
      fuseArrayTransfers(statements, packed, alias, changedSources) || !native
    );
  return changed && !native;
}
