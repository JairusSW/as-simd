import {
  CallExpression,
  IdentifierExpression,
  ImportStatement,
  NamedTypeNode,
  Node,
  Source,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";

const builtins = new Set(["load", "store", "sizeof", "alignof"]);

function bindingNames(statements: Node[], names: Set<string>): void {
  for (const stmt of statements) {
    if (stmt instanceof ImportStatement) {
      if (stmt.namespaceName) names.add(stmt.namespaceName.text);
      for (const decl of stmt.declarations ?? []) names.add(decl.name.text);
    } else if (stmt instanceof VariableStatement) {
      for (const decl of stmt.declarations) names.add(decl.name.text);
    } else {
      const id = (stmt as Node & { name?: IdentifierExpression }).name;
      if (id instanceof IdentifierExpression) names.add(id.text);
    }
  }
}

/** Rewrite only calls referring to the unshadowed builtins. Scalar memory
 * accesses and member calls keep their original AssemblyScript behavior. */
export function lowerVectorMemory(source: Source): void {
  const visit = (node: Node, outer: Set<string>) => {
    const scope = node as Node & {
      statements?: Node[];
      members?: Node[];
      initializer?: Node;
      signature?: { parameters: { name: IdentifierExpression }[] };
      typeParameters?: { name: IdentifierExpression }[];
    };
    const names = new Set(outer);
    bindingNames(scope.statements ?? [], names);
    bindingNames(scope.members ?? [], names);
    if (scope.initializer instanceof VariableStatement)
      bindingNames([scope.initializer], names);
    for (const param of scope.signature?.parameters ?? [])
      names.add(param.name.text);
    for (const type of scope.typeParameters ?? []) names.add(type.name.text);
    if (
      node instanceof CallExpression &&
      node.expression instanceof IdentifierExpression
    ) {
      const op = node.expression.text;
      const t = node.typeArguments?.[0];
      if (
        !names.has("v128") &&
        !names.has(op) &&
        builtins.has(op) &&
        t instanceof NamedTypeNode &&
        node.typeArguments?.length === 1 &&
        t.name.identifier.text === "v128" &&
        !t.name.next
      ) {
        if (op === "load" || op === "store") {
          node.expression = Node.createPropertyAccessExpression(
            Node.createIdentifierExpression("v128", node.expression.range),
            node.expression,
            node.expression.range,
          );
          node.typeArguments = null;
        } else if (node.args.length === 0 && !names.has("usize")) {
          const value = op === "sizeof" ? 16 : 4;
          node.expression = Node.createIdentifierExpression(
            "usize",
            node.expression.range,
          );
          node.typeArguments = null;
          node.args = [
            Node.createIntegerLiteralExpression(i64_new(value), node.range),
          ];
        }
      }
    }
    for (const value of Object.values(node)) {
      if (value instanceof Node && !(value instanceof Source))
        visit(value, names);
      else if (Array.isArray(value))
        for (const child of value)
          if (child instanceof Node) visit(child, names);
    }
  };
  const declared = new Set<string>();
  bindingNames(source.statements, declared);
  for (const statement of source.statements) visit(statement, declared);
}
