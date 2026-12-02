import {
  CallExpression,
  IdentifierExpression,
  ImportStatement,
  NamedTypeNode,
  Node,
  Source,
  TypeDeclaration,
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
  // Top-level type declarations can refer forward. Follow non-generic alias
  // chains to the builtin only, and leave locally shadowed names to asc.
  const aliases = new Set(["v128"]);
  const pending = source.statements.filter(
    (stmt): stmt is TypeDeclaration =>
      stmt instanceof TypeDeclaration && !stmt.typeParameters?.length,
  );
  for (let previous = 0; previous !== aliases.size; ) {
    previous = aliases.size;
    for (const decl of pending) {
      const t = decl.type;
      if (
        t instanceof NamedTypeNode &&
        !t.name.next &&
        !t.isNullable &&
        !t.typeArguments?.length &&
        aliases.has(t.name.identifier.text)
      ) {
        aliases.add(decl.name.text);
      }
    }
  }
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
        aliases.has(t.name.identifier.text) &&
        !names.has(t.name.identifier.text) &&
        !t.typeArguments?.length &&
        !t.isNullable &&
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
  for (const alias of aliases) declared.delete(alias);
  for (const statement of source.statements) visit(statement, declared);
}
