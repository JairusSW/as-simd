import {
  Node,
  NamedTypeNode,
  Source,
} from "assemblyscript/dist/assemblyscript.js";

export function walk(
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

export function simpleType(node: Node | undefined, name: string): boolean {
  return (
    node instanceof NamedTypeNode &&
    !node.name.next &&
    node.name.identifier.text === name &&
    !node.typeArguments?.length &&
    !node.isNullable
  );
}
