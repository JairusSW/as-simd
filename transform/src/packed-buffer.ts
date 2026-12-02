import {
  CallExpression,
  CommonFlags,
  DeclarationStatement,
  ElementAccessExpression,
  FunctionDeclaration,
  IdentifierExpression,
  ImportStatement,
  NamedTypeNode,
  NewExpression,
  Node,
  ParameterNode,
  PropertyAccessExpression,
  Source,
  VariableDeclaration,
} from "assemblyscript/dist/assemblyscript.js";
import { walk, simpleType } from "./source-tree.js";

type Binding = VariableDeclaration | ParameterNode;

function vectorArray(type: Node | null): type is NamedTypeNode {
  return (
    type instanceof NamedTypeNode &&
    !type.name.next &&
    !type.isNullable &&
    type.name.identifier.text === "StaticArray" &&
    type.typeArguments?.length === 1 &&
    simpleType(type.typeArguments[0], "v128")
  );
}

function constructorOf(binding: Binding): NewExpression | undefined {
  if (
    !(binding instanceof VariableDeclaration) ||
    !(binding.flags & CommonFlags.Const) ||
    (binding.type && !vectorArray(binding.type))
  )
    return;
  const init = binding.initializer;
  if (
    init instanceof NewExpression &&
    init.typeName.identifier.text === "StaticArray" &&
    !init.typeName.next &&
    init.typeArguments?.length === 1 &&
    simpleType(init.typeArguments[0], "v128")
  )
    return init;
  return undefined;
}

function safeUse(id: IdentifierExpression, parent: Node | null): boolean {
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

/** Change a whole group of locals and private function parameters together.
 * An unknown caller or escaping value keeps the group's original array ABI. */
export function lowerPackedBuffers(source: Source, alias: string): boolean {
  const reserved = new Set(["StaticArray", "v128", "changetype", "usize"]);
  const functions: FunctionDeclaration[] = [];
  const identifiers = new Map<string, [IdentifierExpression, Node | null][]>();
  let shadowed = false;
  for (const statement of source.statements)
    walk(statement, (node, parent) => {
      if (node instanceof FunctionDeclaration && node.body)
        functions.push(node);
      if (node instanceof DeclarationStatement || node instanceof ParameterNode)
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
  if (shadowed) return false;

  const edges = new Map<Binding, Set<Binding>>();
  const invalid = new Set<Binding>();
  const argumentsToParameters = new Map<Node, ParameterNode>();
  for (const fn of functions) {
    if (
      !source.statements.includes(fn) ||
      fn.flags & CommonFlags.Export ||
      fn.decorators?.length ||
      fn.typeParameters?.length
    )
      continue;
    const uses = identifiers.get(fn.name.text)!;
    if (
      !uses.every(
        ([id, parent]) =>
          id === fn.name ||
          (parent instanceof CallExpression && parent.expression === id),
      )
    )
      continue;
    for (const [i, param] of fn.signature.parameters.entries()) {
      if (!vectorArray(param.type) || param.initializer) continue;
      edges.set(param, new Set());
      for (const [id, parent] of uses) {
        if (id === fn.name) continue;
        const arg = (parent as CallExpression).args[i];
        if (arg instanceof IdentifierExpression)
          argumentsToParameters.set(arg, param);
        else invalid.add(param);
      }
    }
  }

  const resolved = new Set<Node>();
  for (const fn of functions) {
    const bindings = new Map<string, Binding[]>();
    const refs: [IdentifierExpression, Node | null][] = [];
    let nested = false;
    walk(fn, (node, parent) => {
      if (node instanceof FunctionDeclaration && node !== fn) nested = true;
      if (node instanceof IdentifierExpression) refs.push([node, parent]);
      if (
        node instanceof VariableDeclaration ||
        node instanceof ParameterNode
      ) {
        const list = bindings.get(node.name.text) ?? [];
        list.push(node);
        bindings.set(node.name.text, list);
      }
    });
    for (const list of bindings.values()) {
      for (const binding of list) {
        if (constructorOf(binding)) edges.set(binding, new Set());
        if (edges.has(binding) && (nested || list.length !== 1))
          invalid.add(binding);
      }
    }
    if (nested) continue;
    for (const [id, parent] of refs) {
      const list = bindings.get(id.text);
      if (list?.length !== 1) continue;
      const binding = list[0];
      if (!edges.has(binding) || binding.name === id) continue;
      const param = argumentsToParameters.get(id);
      if (param) {
        edges.get(binding)!.add(param);
        edges.get(param)!.add(binding);
        resolved.add(id);
      } else if (!safeUse(id, parent)) invalid.add(binding);
    }
  }
  for (const [arg, param] of argumentsToParameters)
    if (!resolved.has(arg)) invalid.add(param);

  const seen = new Set<Binding>();
  let changed = false;
  for (const start of edges.keys()) {
    if (seen.has(start)) continue;
    const group: Binding[] = [start];
    seen.add(start);
    for (const binding of group)
      for (const other of edges.get(binding)!) {
        if (!seen.has(other)) {
          seen.add(other);
          group.push(other);
        }
      }
    if (
      group.some((b) => invalid.has(b)) ||
      !group.some((b) => constructorOf(b))
    )
      continue;
    for (const binding of group) {
      const init = constructorOf(binding);
      if (init) {
        init.typeName.identifier = Node.createIdentifierExpression(
          alias,
          init.typeName.range,
        );
        init.typeArguments = null;
      }
      if (vectorArray(binding.type)) {
        binding.type.name.identifier = Node.createIdentifierExpression(
          alias,
          binding.type.name.range,
        );
        binding.type.typeArguments = null;
      }
    }
    changed = true;
  }
  return changed;
}
