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

function walk(
  node: Node,
  visit: (node: Node, parent: Node | null) => void,
  parent: Node | null = null,
): void {
  visit(node, parent);
  for (const value of Object.values(node)) {
    if (value instanceof Node && !(value instanceof Source))
      walk(value, visit, node);
    else if (Array.isArray(value))
      for (const child of value)
        if (child instanceof Node) walk(child, visit, node);
  }
}

function simpleType(node: Node | undefined, name: string): boolean {
  return (
    node instanceof NamedTypeNode &&
    !node.name.next &&
    node.name.identifier.text === name &&
    !node.typeArguments?.length &&
    !node.isNullable
  );
}

/** Change storage only when all typed uses of a local buffer are visible. */
export function lowerPackedBuffers(source: Source, alias: string): boolean {
  const reserved = new Set(["StaticArray", "v128", "changetype", "usize"]);
  const functions: FunctionDeclaration[] = [];
  let shadowed = false;
  for (const statement of source.statements)
    walk(statement, (node) => {
      if (node instanceof FunctionDeclaration && node.body)
        functions.push(node);
      if (node instanceof DeclarationStatement || node instanceof ParameterNode)
        shadowed ||= reserved.has(node.name.text);
      if (node instanceof ImportStatement && node.namespaceName)
        shadowed ||= reserved.has(node.namespaceName.text);
      const params = (
        node as Node & { typeParameters?: { name: IdentifierExpression }[] }
      ).typeParameters;
      if (params?.some((param) => reserved.has(param.name.text)))
        shadowed = true;
    });
  if (shadowed) return false;

  let changed = false;
  for (const fn of functions) {
    const candidates: VariableDeclaration[] = [];
    const references = new Map<string, [IdentifierExpression, Node | null][]>();
    walk(fn, (node, parent) => {
      if (node instanceof IdentifierExpression) {
        const uses = references.get(node.text) ?? [];
        uses.push([node, parent]);
        references.set(node.text, uses);
      }
      if (
        node instanceof VariableDeclaration &&
        node.flags & CommonFlags.Const &&
        !node.type &&
        node.initializer instanceof NewExpression
      ) {
        const init = node.initializer;
        if (
          init.typeName.identifier.text === "StaticArray" &&
          !init.typeName.next &&
          init.typeArguments?.length === 1 &&
          simpleType(init.typeArguments[0], "v128")
        )
          candidates.push(node);
      }
    });
    for (const decl of candidates) {
      const allowed = references
        .get(decl.name.text)!
        .every(
          ([id, parent]) =>
            id === decl.name ||
            (parent instanceof ElementAccessExpression &&
              parent.expression === id) ||
            (parent instanceof PropertyAccessExpression &&
              parent.expression === id &&
              parent.property.text === "length") ||
            (parent instanceof CallExpression &&
              parent.args.length === 1 &&
              parent.args[0] === id &&
              parent.expression instanceof IdentifierExpression &&
              parent.expression.text === "changetype" &&
              parent.typeArguments?.length === 1 &&
              simpleType(parent.typeArguments[0], "usize")),
        );
      if (!allowed) continue;
      const init = decl.initializer as NewExpression;
      init.typeName.identifier = Node.createIdentifierExpression(
        alias,
        init.typeName.identifier.range,
      );
      init.typeArguments = null;
      changed = true;
    }
  }
  return changed;
}
