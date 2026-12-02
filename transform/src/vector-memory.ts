import { simpleType } from "./source-tree.js";
import {
  CallExpression,
  IdentifierExpression,
  ImportStatement,
  IntegerLiteralExpression,
  NamedTypeNode,
  Node,
  Source,
  TypeDeclaration,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";

const primitive = new Set(
  "bool i8 u8 i16 u16 i32 u32 i64 u64 isize usize f32 f64".split(" "),
);
const traits = new Map([
  ["isVector", ["isVector", "vectorValue"]],
  ["isReference", ["referenceType", "referenceValue"]],
  ["isManaged", ["managedType", "managedValue"]],
]);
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
export function lowerVectorMemory(
  source: Source,
  direct: boolean,
  helper: string,
): boolean {
  let usesHelper = false;
  const loads = new WeakMap<Node, CallExpression>();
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
  const visit = (node: Node, outer: Set<string>): Node => {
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
    for (const [key, value] of Object.entries(node)) {
      if (value instanceof Node && !(value instanceof Source)) {
        const child = visit(value, names);
        if (child !== value)
          (node as unknown as Record<string, Node>)[key] = child;
      } else if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++)
          if (value[i] instanceof Node) value[i] = visit(value[i], names);
      }
    }
    if (
      node instanceof CallExpression &&
      node.expression instanceof IdentifierExpression
    ) {
      const op = node.expression.text;
      const t = node.typeArguments?.[0];
      const trait = traits.get(op);
      if (
        trait &&
        !names.has(op) &&
        node.args.length <= 1 &&
        (node.typeArguments?.length === 1 ||
          (!node.typeArguments?.length && node.args.length === 1)) &&
        !(t instanceof NamedTypeNode && primitive.has(t.name.identifier.text))
      ) {
        usesHelper = true;
        node.expression = Node.createPropertyAccessExpression(
          Node.createIdentifierExpression(helper, node.range),
          Node.createIdentifierExpression(trait[node.args.length], node.range),
          node.range,
        );
        return node;
      }
      if (
        direct &&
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
      } else if (
        builtins.has(op) &&
        !names.has(op) &&
        t instanceof NamedTypeNode &&
        node.typeArguments?.length === 1 &&
        !primitive.has(t.name.identifier.text) &&
        (op === "load" || op === "store" || node.args.length === 0)
      ) {
        // Let asc resolve generic parameters, imported aliases, and user
        // classes. Preserve the original scalar builtin and its immediates.
        usesHelper = true;
        const member = (name: string) =>
          Node.createPropertyAccessExpression(
            Node.createIdentifierExpression(helper, node.range),
            Node.createIdentifierExpression(name, node.range),
            node.range,
          );
        if (op === "sizeof" || op === "alignof") {
          node.expression = member(op === "sizeof" ? "size" : "alignment");
        } else {
          const call = (name: string, args: typeof node.args) =>
            Node.createCallExpression(
              member(name),
              node.typeArguments,
              args,
              node.range,
            );
          let vector = call(
            op === "load" ? "vectorLoad" : "vectorStore",
            node.args,
          );
          const load = op === "store" && loads.get(node.args[1]);
          if (
            load &&
            process.env["AS_SIMD_GENERIC_COPY"] !== "0" &&
            simpleType(t, t.name.identifier.text) &&
            simpleType(load.typeArguments?.[0], t.name.identifier.text) &&
            load.args.length <= 2 &&
            (node.args.length === 2 ||
              (node.args.length === 3 &&
                node.args[2] instanceof IntegerLiteralExpression))
          ) {
            // The store offset is constant. Evaluate dst then src, snapshot
            // both words, and only then attempt the full-width destination.
            const zero = () =>
              Node.createIntegerLiteralExpression(i64_new(0), node.range);
            vector = Node.createCallExpression(
              member("copy"),
              null,
              [
                node.args[0],
                load.args[0],
                load.args[1] ?? zero(),
                node.args[2] ?? zero(),
              ],
              node.range,
            );
          }
          const result = Node.createTernaryExpression(
            call("isVector", []),
            vector,
            node,
            node.range,
          );
          if (op === "load") loads.set(result, node);
          return result;
        }
      }
    }
    return node;
  };
  const declared = new Set<string>();
  bindingNames(source.statements, declared);
  if (direct) for (const alias of aliases) declared.delete(alias);
  for (const statement of source.statements) visit(statement, declared);
  return usesHelper;
}
