import {
  ASTBuilder,
  BinaryExpression,
  BlockStatement,
  CallExpression,
  CommonFlags,
  DeclarationStatement,
  DecoratorKind,
  Expression,
  ExpressionStatement,
  FunctionDeclaration,
  IdentifierExpression,
  IfStatement,
  ImportStatement,
  IntegerLiteralExpression,
  Node,
  ParameterKind,
  ParenthesizedExpression,
  PropertyAccessExpression,
  ReturnStatement,
  Source,
  Statement,
  Token,
  UnaryPrefixExpression,
  VariableDeclaration,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { genericLaneType, simpleType, walk } from "./source-tree.js";
import { wordLanes } from "./word-lanes.js";

type Resolver = (expr: Expression) => Expression;
type ByteHalf = { a: string; b: string; signedA: boolean; signedB: boolean };
type Dot = ByteHalf & { acc: Expression };
type StorePlan = { helper: string; types: number; definition: string };

function method(expr: Expression): string | undefined {
  if (
    !(expr instanceof CallExpression) ||
    !(expr.expression instanceof PropertyAccessExpression)
  )
    return;
  const { expression, property } = expr.expression;
  if (!(expression instanceof IdentifierExpression)) return;
  const ns = expression.text,
    op = property.text;
  if (!expr.typeArguments?.length) {
    if (ns === "v128" && (op === "load" || op === "store")) return op;
    if (ns === "i32x4" && op === "shuffle") return "shuffle";
    const spec = wordLanes.get(ns + "." + op);
    return spec && expr.args.length === spec[1] ? spec[0] : undefined;
  }
  if (ns !== "v128") return;
  const type = genericLaneType(expr);
  return (
    type &&
    (op === "shuffle" && type === "i32" ? "shuffle" : op + "<" + type + ">")
  );
}

function args(
  expr: Expression,
  op: string,
  count: number,
): Expression[] | undefined {
  return expr instanceof CallExpression &&
    expr.args.length === count &&
    method(expr) === op
    ? expr.args
    : undefined;
}

function identifier(expr: Expression): string | undefined {
  return expr instanceof IdentifierExpression ? expr.text : undefined;
}

function byteHalf(expr: Expression, high: boolean): ByteHalf | undefined {
  const part = high ? "high" : "low";
  const dot = args(expr, "dot<i16>", 2);
  const signedSum = args(expr, "extadd_pairwise<i16>", 1);
  const unsignedSum = args(expr, "extadd_pairwise<u16>", 1);
  const sum = signedSum ?? unsignedSum;
  if (sum) {
    const product = args(
      sum[0],
      `extmul_${part}<${signedSum ? "i8" : "u8"}>`,
      2,
    );
    if (product) {
      const a = identifier(product[0]),
        b = identifier(product[1]);
      if (a && b) return { a, b, signedA: !!signedSum, signedB: !!signedSum };
    }
  }
  const product = dot ?? (sum && args(sum[0], "mul<i16>", 2));
  if (!product) return;
  function operand(value: Expression) {
    const s = args(value, `extend_${part}<i8>`, 1);
    const u = args(value, `extend_${part}<u8>`, 1);
    const lane = s ?? u;
    const name = lane && identifier(lane[0]);
    if (name) return { name, signed: !!s };
    return undefined;
  }
  const a = operand(product[0]),
    b = operand(product[1]);
  if (!a || !b || (!dot && !!unsignedSum === (a.signed || b.signed))) return;
  return { a: a.name, b: b.name, signedA: a.signed, signedB: b.signed };
}

function join(
  expr: Expression,
  resolve: Resolver,
): { lo: string; hi: string; acc: Expression } | undefined {
  const sum = args(expr, "add<i32>", 2);
  const terms = sum && args(sum[0], "add<i32>", 2);
  if (!terms) return;
  function shuffle(value: Expression, parity: number) {
    const inputs = args(resolve(value), "shuffle", 6);
    if (
      !inputs ||
      !inputs
        .slice(2)
        .every(
          (lane, i) =>
            lane instanceof IntegerLiteralExpression &&
            i64_to_f64(lane.value) === 2 * i + parity,
        )
    )
      return;
    return [identifier(inputs[0]), identifier(inputs[1])];
  }
  const even = shuffle(terms[0], 0),
    odd = shuffle(terms[1], 1);
  if (even?.[0] && even[1] && odd?.[0] === even[0] && odd[1] === even[1]) {
    return { lo: even[0], hi: even[1], acc: sum![1] };
  }
  return undefined;
}

function directCall(expr: Expression): CallExpression | undefined {
  return expr instanceof CallExpression &&
    expr.expression instanceof IdentifierExpression &&
    expr.args.length === 3
    ? expr
    : undefined;
}

function vectorFunction(fn: FunctionDeclaration): boolean {
  return (
    !(fn.flags & (CommonFlags.Export | CommonFlags.Declare)) &&
    !fn.decorators?.some((d) => d.decoratorKind !== DecoratorKind.Inline) &&
    fn.body instanceof BlockStatement &&
    simpleType(fn.signature.returnType, "v128") &&
    fn.signature.parameters.length === 3 &&
    new Set(fn.signature.parameters.map((p) => p.name.text)).size === 3 &&
    fn.signature.parameters.every(
      (p) =>
        p.parameterKind === ParameterKind.Default &&
        !p.initializer &&
        simpleType(p.type, "v128"),
    )
  );
}

function constLocals(
  stmts: readonly Statement[],
): Map<string, VariableDeclaration> | undefined {
  const locals = new Map<string, VariableDeclaration>();
  for (const stmt of stmts) {
    if (!(stmt instanceof VariableStatement)) return;
    for (const value of stmt.declarations) {
      if (
        !(value.flags & CommonFlags.Const) ||
        !value.initializer ||
        (value.type && !simpleType(value.type, "v128")) ||
        locals.has(value.name.text)
      )
        return;
      locals.set(value.name.text, value);
    }
  }
  return locals;
}

function selector(expr: Expression, types: readonly string[]): boolean {
  if (expr instanceof ParenthesizedExpression)
    return selector(expr.expression, types);
  if (
    expr instanceof UnaryPrefixExpression &&
    expr.operator === Token.Exclamation
  )
    return selector(expr.operand, types);
  if (
    expr instanceof BinaryExpression &&
    (expr.operator === Token.Ampersand_Ampersand ||
      expr.operator === Token.Bar_Bar)
  )
    return selector(expr.left, types) && selector(expr.right, types);
  return (
    expr instanceof CallExpression &&
    identifier(expr.expression) === "isSigned" &&
    expr.args.length === 0 &&
    expr.typeArguments?.length === 1 &&
    types.some((type) => simpleType(expr.typeArguments![0], type))
  );
}

/** Replace whole four-byte accumulators without changing the public vector API.
 * The captures must be byte loads whose addresses can be evaluated together. */
export function lowerWordDotStreams(
  source: Source,
  prefix: string,
  schedule: "packed" | "center" | "scalar" | "jsc-x64",
  parse: (text: string) => Statement,
): boolean {
  const useScalars = (signedA: boolean, signedB: boolean) =>
    schedule === "scalar" || (schedule === "jsc-x64" && (signedA || signedB));
  const center = schedule === "center";
  const functions = source.statements.filter(
    (stmt): stmt is FunctionDeclaration =>
      stmt instanceof FunctionDeclaration &&
      stmt.body instanceof BlockStatement,
  );
  const names = new Set([
    "v128",
    "i16x8",
    "i32x4",
    "isSigned",
    "usize",
    "i8",
    "u8",
    "i16",
    "u16",
    "i32",
  ]);
  const combiner = new Set<string>();
  const generated = new Map<string, Statement>();
  const blocked = new Set<string>();
  for (const stmt of source.statements) {
    if (stmt instanceof DeclarationStatement) blocked.add(stmt.name.text);
    const declarations =
      stmt instanceof ImportStatement || stmt instanceof VariableStatement
        ? stmt.declarations
        : undefined;
    if (stmt instanceof ImportStatement && stmt.namespaceName)
      blocked.add(stmt.namespaceName.text);
    for (const decl of declarations ?? []) blocked.add(decl.name.text);
  }
  if ([...names].some((name) => blocked.has(name))) return false;
  for (const fn of functions) {
    if (!vectorFunction(fn) || fn.typeParameters?.length) continue;
    const statements = (fn.body as BlockStatement).statements;
    const ret = statements.at(-1);
    if (!(ret instanceof ReturnStatement) || !ret.value) continue;
    const aliases = constLocals(statements.slice(0, -1));
    const [lo, hi, acc] = fn.signature.parameters.map(
      (param) => param.name.text,
    );
    if (
      !aliases ||
      (aliases.size !== 0 && aliases.size !== 2) ||
      [...aliases.values()].some((decl) => {
        const shuffle = args(decl.initializer!, "shuffle", 6);
        return (
          !shuffle ||
          identifier(shuffle[0]) !== lo ||
          identifier(shuffle[1]) !== hi ||
          !shuffle
            .slice(2)
            .every(
              (lane) =>
                lane instanceof IntegerLiteralExpression &&
                i64_to_f64(lane.value) >= 0 &&
                i64_to_f64(lane.value) < 8,
            )
        );
      })
    )
      continue;
    const shape = join(
      ret.value,
      (expr) => aliases.get(identifier(expr) ?? "")?.initializer ?? expr,
    );
    if (
      shape &&
      shape.lo === lo &&
      shape.hi === hi &&
      identifier(shape.acc) === acc &&
      [lo, hi, acc].every((name) => !names.has(name) && !aliases.has(name)) &&
      [...aliases.keys()].every((name) => !names.has(name))
    )
      combiner.add(fn.name.text);
  }
  function dot(
    value: Expression,
    locals: ReadonlyMap<string, VariableDeclaration> = new Map(),
  ): Dot | undefined {
    const resolve = (expr: Expression) =>
      locals.get(identifier(expr) ?? "")?.initializer ?? expr;
    const call = directCall(value);
    let lo: Expression, hi: Expression, acc: Expression;
    if (
      call &&
      !call.typeArguments?.length &&
      combiner.has(identifier(call.expression)!)
    ) {
      [lo, hi, acc] = call.args;
    } else {
      const shape = join(value, resolve);
      if (!shape) return;
      lo = locals.get(shape.lo)?.initializer!;
      hi = locals.get(shape.hi)?.initializer!;
      acc = shape.acc;
      if (!lo || !hi) return;
    }
    const lower = byteHalf(resolve(lo), false),
      upper = byteHalf(resolve(hi), true);
    if (
      !lower ||
      !upper ||
      lower.a !== upper.a ||
      lower.b !== upper.b ||
      lower.signedA !== upper.signedA ||
      lower.signedB !== upper.signedB
    )
      return;
    return { ...lower, acc };
  }
  const plans = new Map<string, StorePlan>();
  for (const fn of functions) {
    if (!vectorFunction(fn)) continue;
    const params = fn.signature.parameters.map((param) => param.name.text);
    if (
      params.some(
        (name) => names.has(name) || name === "isSigned" || combiner.has(name),
      )
    )
      continue;
    const types = fn.typeParameters?.map((type) => type.name.text) ?? [];
    if (
      fn.typeParameters?.some(
        (type) =>
          type.extendsType || type.defaultType || names.has(type.name.text),
      )
    )
      continue;
    const emit = (stmt: Statement | undefined): string | undefined => {
      const ret =
        stmt instanceof BlockStatement && stmt.statements.length === 1
          ? stmt.statements[0]
          : stmt;
      if (!(ret instanceof ReturnStatement) || !ret.value) return;
      const plan = dot(ret.value);
      if (
        !plan ||
        plan.a !== params[0] ||
        plan.b !== params[1] ||
        identifier(plan.acc) !== params[2]
      )
        return;
      const scalar = useScalars(plan.signedA, plan.signedB);
      return `return ${prefix}.storeByteDotWords(d, a, b, c, ${plan.signedA}, ${plan.signedB}, ${scalar}, ${center});`;
    };
    const statements = (fn.body as BlockStatement).statements;
    const fallback = emit(statements.at(-1));
    if (!fallback) continue;
    const arms: string[] = [];
    if (
      !statements.slice(0, -1).every((stmt) => {
        if (
          !(stmt instanceof IfStatement) ||
          stmt.ifFalse ||
          !selector(stmt.condition, types)
        )
          return false;
        const branch = emit(stmt.ifTrue);
        if (!branch) return false;
        arms.push(`if (${ASTBuilder.build(stmt.condition)}) { ${branch} }`);
        return true;
      })
    )
      continue;
    const helper = prefix + "Apply" + plans.size;
    const parameters = "d: usize, a: usize, b: usize, c: usize";
    const generics = types.length ? "<" + types.join(", ") + ">" : "";
    const definition = `@inline function ${helper}${generics}(${parameters}): void { ${arms.join(" ")} ${fallback} }`;
    plans.set(fn.name.text, { helper, types: types.length, definition });
  }

  let changed = false;
  for (const fn of functions) {
    const body = fn.body as BlockStatement;
    const locals = new Map<string, VariableDeclaration>();
    const parameters = new Set(
      fn.signature.parameters.map((param) => param.name.text),
    );
    const shadow = (name: string) =>
      names.has(name) || plans.has(name) || combiner.has(name);
    let shadowed =
      [...parameters].some(shadow) ||
      !!fn.typeParameters?.some((type) => shadow(type.name.text));
    walk(body, (node) => {
      if (node instanceof DeclarationStatement) {
        const name = node.name.text;
        if (shadow(name) || node instanceof FunctionDeclaration)
          shadowed = true;
        if (node instanceof VariableDeclaration) {
          if (parameters.has(name) || locals.has(name)) shadowed = true;
          locals.set(name, node);
        }
      }
    });
    if (shadowed) continue;
    const addresses = (expr: Expression): boolean => {
      if (expr instanceof IntegerLiteralExpression) return true;
      if (
        expr instanceof BinaryExpression &&
        (expr.operator === Token.Plus || expr.operator === Token.Minus)
      )
        return addresses(expr.left) && addresses(expr.right);
      const name = identifier(expr);
      return (
        !!name &&
        (simpleType(locals.get(name)?.type ?? undefined, "usize") ||
          fn.signature.parameters.some(
            (param) =>
              param.name.text === name && simpleType(param.type, "usize"),
          ))
      );
    };
    const load = (expr: Expression) => args(expr, "load", 1)?.[0];
    const blocks: BlockStatement[] = [];
    walk(body, (node) => {
      if (node instanceof BlockStatement) blocks.push(node);
    });
    for (const block of blocks)
      for (let i = 0; i < block.statements.length; i++) {
        const stmt = block.statements[i];
        if (!(stmt instanceof ExpressionStatement)) continue;
        const operands = args(stmt.expression, "store", 2);
        if (!operands || !addresses(operands[0])) continue;
        const call = directCall(operands[1]);
        const plan = call && plans.get(identifier(call.expression)!);
        if (call && plan && (call.typeArguments?.length ?? 0) === plan.types) {
          const inputs = call.args.map(load);
          if (
            inputs.every(
              (input): input is Expression => !!input && addresses(input),
            )
          ) {
            stmt.expression = Node.createCallExpression(
              Node.createIdentifierExpression(plan.helper, call.range),
              call.typeArguments,
              [operands[0], ...inputs],
              call.range,
            );
            if (!generated.has(plan.helper))
              generated.set(plan.helper, parse(plan.definition));
            changed = true;
            continue;
          }
        }
        // A contiguous run of two loads and two dot definitions can be
        // consumed as a unit if none of those locals are used elsewhere.
        for (let count = 1; count <= 4 && count <= i; count++) {
          const captures = constLocals(block.statements.slice(i - count, i));
          if (!captures || captures.size > 4) break;
          if (captures.size !== 4) continue;
          const result = dot(operands[1], captures);
          if (!result) break;
          const [first, second] = captures.keys();
          if (result.a !== first || result.b !== second || first === second)
            break;
          const a = load(captures.get(first)!.initializer!);
          const b = load(captures.get(second)!.initializer!);
          const c = load(result.acc);
          if (!a || !b || !c || !addresses(a) || !addresses(b) || !addresses(c))
            break;
          const last = [...captures.values()].slice(2);
          if (
            last.some((decl) => {
              const half =
                byteHalf(decl.initializer!, false) ??
                byteHalf(decl.initializer!, true);
              return !half || half.a !== first || half.b !== second;
            })
          )
            break;
          let escaping = false;
          const authorized = new Set<Node>();
          for (const item of block.statements.slice(i - count, i + 1))
            walk(item, (node) => authorized.add(node));
          walk(body, (node) => {
            if (
              node instanceof IdentifierExpression &&
              captures.has(node.text) &&
              !authorized.has(node)
            )
              escaping = true;
          });
          if (escaping) break;
          const range = stmt.expression.range;
          const member = Node.createPropertyAccessExpression(
            Node.createIdentifierExpression(prefix, range),
            Node.createIdentifierExpression("storeByteDotWords", range),
            range,
          );
          const signed = (value: boolean) =>
            value
              ? Node.createTrueExpression(range)
              : Node.createFalseExpression(range);
          stmt.expression = Node.createCallExpression(
            member,
            null,
            [
              operands[0],
              a,
              b,
              c,
              signed(result.signedA),
              signed(result.signedB),
              signed(useScalars(result.signedA, result.signedB)),
              signed(center),
            ],
            range,
          );
          block.statements.splice(i - count, count);
          i -= count;
          changed = true;
          break;
        }
      }
  }
  if (changed) source.statements.push(...generated.values());
  return changed;
}
