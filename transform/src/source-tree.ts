import {
  ASTBuilder,
  Node,
  CallExpression,
  NamedTypeNode,
  Source,
} from "assemblyscript/dist/assemblyscript.js";

/** A failed proof printer must leave the original program to the compiler. */
export function buildProofText(node: Node): string | undefined {
  try {
    return ASTBuilder.build(node);
  } catch {
    return undefined;
  }
}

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

export function genericLaneType(call: CallExpression): string | undefined {
  const type = call.typeArguments?.[0];
  if (call.typeArguments?.length !== 1 || !(type instanceof NamedTypeNode))
    return;
  const name = type.name.identifier.text;
  if (
    /^(?:[iu](?:8|16|32|64)|f(?:32|64))$/.test(name) &&
    simpleType(type, name)
  )
    return name;
  return undefined;
}
