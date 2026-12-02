import {
  BinaryExpression,
  CallExpression,
  CommonFlags,
  DeclarationStatement,
  DecoratorKind,
  ElementAccessExpression,
  Expression,
  ExpressionStatement,
  FunctionDeclaration,
  IdentifierExpression,
  ImportStatement,
  NamedTypeNode,
  NewExpression,
  Node,
  ParameterNode,
  PropertyAccessExpression,
  ReturnStatement,
  Source,
  Token,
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

function vectorConstructor(init: Node): init is NewExpression {
  if (
    init instanceof NewExpression &&
    init.typeName.identifier.text === "StaticArray" &&
    !init.typeName.next &&
    init.typeArguments?.length === 1 &&
    simpleType(init.typeArguments[0], "v128")
  )
    return true;
  return false;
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
  native = false,
): boolean {
  const reserved = new Set(["StaticArray", "v128", "changetype", "usize"]);
  const functions: FunctionDeclaration[] = [];
  const statements: ExpressionStatement[] = [];
  const packedMethods = process.env["AS_SIMD_PACKED_METHODS"] !== "0";
  const methodReceivers = new Set<Node>();
  const atCalls = new Map<Node, CallExpression>();
  const identifiers = new Map<string, [IdentifierExpression, Node | null][]>();
  let shadowed = false;
  for (const statement of source.statements)
    walk(statement, (node, parent) => {
      if (node instanceof ExpressionStatement) statements.push(node);
      if (
        packedMethods &&
        node instanceof CallExpression &&
        node.expression instanceof PropertyAccessExpression
      ) {
        const method = node.expression.property.text;
        // The mutators return the array itself. Only discardable results can
        // enter this local representation without exposing a different ABI.
        if (
          method === "at" ||
          (parent instanceof ExpressionStatement &&
            ((method === "fill" && node.args.length === 1) ||
              method === "reverse" ||
              method === "copyWithin"))
        ) {
          methodReceivers.add(node.expression.expression);
          if (
            method === "at" &&
            process.env["AS_SIMD_PACKED_AT"] !== "0" &&
            node.args.length === 1 &&
            !node.typeArguments?.length
          )
            atCalls.set(node.expression.expression, node);
        }
      }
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

  type Slot = Binding | FunctionDeclaration;
  const edges = new Map<Slot, Set<Slot>>();
  const invalid = new Set<Slot>();
  const inputs = new Map<Node, Slot>();
  const results = new Map<Node, FunctionDeclaration>();
  const constructors = new Map<Slot, NewExpression[]>();
  const connect = (a: Slot, b: Slot) => {
    edges.get(a)!.add(b);
    edges.get(b)!.add(a);
  };
  for (const fn of functions) {
    if (
      !source.statements.includes(fn) ||
      fn.flags & CommonFlags.Export ||
      fn.decorators?.some((d) => d.decoratorKind !== DecoratorKind.Inline) ||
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
    const calls = uses
      .filter(([id]) => id !== fn.name)
      .map(([, p]) => p as CallExpression);
    if (vectorArray(fn.signature.returnType)) {
      edges.set(fn, new Set());
      for (const call of calls) results.set(call, fn);
    }
    for (const [index, param] of fn.signature.parameters.entries()) {
      if (!vectorArray(param.type) || param.initializer) continue;
      edges.set(param, new Set());
      for (const call of calls) {
        const arg = call.args[index];
        if (arg) inputs.set(arg, param);
        else invalid.add(param);
      }
    }
  }

  const packed = new Set<Node>();
  const elements = new Map<Slot, Node[]>();
  const resolved = new Set<Node>();
  const inspectedCalls = new Set<Node>();
  for (const fn of functions) {
    const bindings = new Map<string, Binding[]>();
    const refs: [Node, Node | null][] = [];
    let nested = false;
    walk(fn, (node, parent) => {
      if (node instanceof FunctionDeclaration && node !== fn) nested = true;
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
        node instanceof ReturnStatement
      )
        refs.push([node, parent]);
    });
    for (const list of bindings.values()) {
      for (const binding of list) {
        if (
          binding instanceof VariableDeclaration &&
          binding.flags & CommonFlags.Const &&
          (!binding.type || vectorArray(binding.type)) &&
          binding.initializer &&
          (vectorConstructor(binding.initializer) ||
            results.has(binding.initializer) ||
            binding.initializer instanceof IdentifierExpression)
        ) {
          edges.set(binding, new Set());
          inputs.set(binding.initializer, binding);
        }
        if (edges.has(binding) && (nested || list.length !== 1))
          invalid.add(binding);
      }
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
    for (const [node, parent] of refs) {
      // Native vector arrays always use inline 16-byte elements, including
      // parameters whose allocation site belongs to another module.
      const access =
        parent instanceof ElementAccessExpression && parent.expression === node
          ? parent
          : atCalls.get(node);
      if (native && access && node instanceof IdentifierExpression) {
        const list = bindings.get(node.text);
        if (list?.length === 1 && vectorArray(list[0].type)) packed.add(access);
      }
      const target = inputs.get(node);
      if (target && vectorConstructor(node)) {
        const list = constructors.get(target) ?? [];
        list.push(node);
        constructors.set(target, list);
        resolved.add(node);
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
      if (target) {
        connect(producer, target);
        resolved.add(node);
      } else if (!methodReceivers.has(node) && !safeUse(node, parent))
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
      group.some((b) => invalid.has(b)) ||
      !group.some((b) => constructors.has(b))
    )
      continue;
    for (const binding of group) {
      for (const use of elements.get(binding) ?? []) packed.add(use);
      if (native) continue;
      for (const init of constructors.get(binding) ?? []) {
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
      if (vectorArray(type)) {
        type.name.identifier = Node.createIdentifierExpression(
          alias,
          type.name.range,
        );
        type.typeArguments = null;
      }
    }
    changed = true;
  }
  if (
    (changed || packed.size) &&
    process.env["AS_SIMD_PACKED_TRANSFERS"] !== "0"
  )
    return fuseArrayTransfers(statements, packed, alias) || !native;
  return changed && !native;
}
