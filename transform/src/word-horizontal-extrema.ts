import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, DecoratorKind, Expression, ExpressionStatement,
  FunctionDeclaration, IfStatement, IntegerLiteralExpression, Node, ParameterKind, ParenthesizedExpression, PropertyAccessExpression,
  ReturnStatement, Source, Statement, Token, UnaryPostfixExpression, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";
import { wordLaneRead } from "./word-scalar-reads.js";
import { wordStreamName as name, type WordStreamSetup } from "./word-stream-loop.js";

type Scalar = "i32" | "u32";
type Shape = { type: Scalar; lane: string; comparator: "min" | "max"; width: number };
type Helper = Shape & { vectorParam: number };
type Uses = { lanes: number; seed: boolean };
const scalars = ["i32", "u32"] as const;
function scalarType(node: Parameters<typeof simpleType>[0]): Scalar | undefined {
  return scalars.find(type => simpleType(node, type));
}

function matchTree(statements: readonly Statement[], expression: Expression, vector: string, accumulator: string,
  type: Scalar, injected: readonly string[],
): Shape | undefined {
  const bindings = new Map<string, Uses>([[accumulator, { lanes: 0, seed: true }]]);
  let comparator: Shape["comparator"] | undefined;
  let width = 0;
  const unsigned = type === "u32";
  function read(expr: Expression, depth = 0): Uses | undefined {
    if (depth > 24) return;
    if (expr instanceof ParenthesizedExpression) return read(expr.expression, depth + 1);
    const id = name(expr);
    if (id !== undefined) return bindings.get(id);
    if (!(expr instanceof CallExpression) || expr.args.length !== 2) return;
    const op = name(expr.expression);
    if (op === "min" || op === "max") {
      if ((comparator && comparator !== op) || expr.typeArguments?.length !== 1 ||
          !simpleType(expr.typeArguments[0], type)) return;
      comparator = op;
      const a = read(expr.args[0], depth + 1), b = read(expr.args[1], depth + 1);
      if (!a || !b || (a.lanes & b.lanes) || (a.seed && b.seed)) return;
      return { lanes: a.lanes | b.lanes, seed: a.seed || b.seed };
    }
    const lane = wordLaneRead(expr, injected);
    if (!lane || name(lane.input) !== vector || !/^[iu](8|16|32)$/.test(lane.type) ||
        (width && lane.width !== width) ||
        (lane.width !== 32 && lane.type.startsWith("u") !== unsigned)) return;
    width = lane.width;
    return { lanes: 1 << lane.lane, seed: false };
  }
  for (const statement of statements) {
    if (!(statement instanceof VariableStatement)) return;
    for (const decl of statement.declarations) {
      const id = decl.name.text;
      if (!decl.initializer || !(decl.flags & CommonFlags.Const) || id === vector || bindings.has(id) ||
          (decl.type && !simpleType(decl.type, type))) return;
      const value = read(decl.initializer);
      if (!value) return;
      bindings.set(id, value);
    }
  }
  const uses = read(expression);
  if (!comparator || !width || !uses?.seed || uses.lanes !== (1 << (128 / width)) - 1) return;
  return { type, lane: (unsigned ? "u" : "i") + width, comparator, width };
}

export function wordExtremaHelpers(source: Source, injected: readonly string[]): Map<string, Helper> {
  const result = new Map<string, Helper>();
  for (const candidate of source.statements) {
    if (!(candidate instanceof FunctionDeclaration) || candidate.typeParameters?.length ||
        candidate.flags & (CommonFlags.Export | CommonFlags.Declare) ||
        candidate.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline) ||
        !(candidate.body instanceof BlockStatement)) continue;
    const type = scalarType(candidate.signature.returnType);
    const params = candidate.signature.parameters;
    if (!type || params.length !== 2 || params.some(p => p.parameterKind !== ParameterKind.Default || p.initializer))
      continue;
    const vectorParam = params.findIndex(p => simpleType(p.type, "v128"));
    if (vectorParam < 0 || !simpleType(params[1 - vectorParam].type, type)) continue;
    const statements = candidate.body.statements;
    const last = statements.at(-1);
    if (!(last instanceof ReturnStatement) || !last.value || statements.length > 25) continue;
    const shape = matchTree(statements.slice(0, -1), last.value, params[vectorParam].name.text,
      params[1 - vectorParam].name.text, type, injected);
    if (shape) result.set(candidate.name.text, { ...shape, vectorParam });
  }
  return result;
}

function ordinaryLoad(expr: Expression): CallExpression | undefined {
  if (expr instanceof CallExpression && expr.args.length === 1 &&
      expr.expression instanceof PropertyAccessExpression && name(expr.expression.expression) === "v128" &&
      expr.expression.property.text === "load" && !expr.typeArguments?.length) return expr;
  return undefined;
}

function helperBody(prefix: string, helper: string, shape: Shape, mode: string): string {
  const { type, width, lane, comparator } = shape;
  const max = comparator === "max";
  const limit = 2 ** (width - (type === "i32" ? 1 : 0));
  const neutral = max ? type === "i32" ? -limit : 0 : limit - 1;
  const scalar = (mode === "scalar32" || mode === "direct32") && width === 32;
  const unit = scalar ? 4 : 8;
  const group = mode === "packed" ? 1 : 2;
  const words = 16 / unit;
  const count = words * group;
  const combine = (a: string, b: string) =>
    scalar ? `${comparator}<${type}>(${a}, ${b})` :
      `${prefix}.borrowExtremum<${lane}, ${max ? "bool" : "i32"}, bool>(${a}, ${b})`;
  const seedWord = scalar ? String(neutral) :
    "0x" + BigInt.asUintN(width, BigInt(neutral)).toString(16).padStart(width / 4, "0").repeat(64 / width);
  const accumulator = scalar ? type : "u64";
  const at = (i: number) => `w${i}`;
  const step = (i: number) => {
    // Advance each vector's base as usize before applying any static load offset.
    const ptr = i < words ? "src" : "(src + 16)";
    return `${at(i)} = ${combine(at(i), `load<${accumulator}>(${ptr}, ${(i % words) * unit})`)};`;
  };
  const finish = Array.from({ length: count }, (_, i) => at(i)).reduce(combine);
  const masks: string[] = [];
  if (!scalar) for (let shift = 32; shift >= width; shift /= 2) masks.push(`best = ${combine("best", `best >> ${shift}`)};`);
  return `
    function ${helper}(src: usize, count: u32, seed: ${type}): ${type} {
      ${Array.from({ length: count }, (_, i) => `let ${at(i)}: ${accumulator} = ${seedWord};`).join("\n")}
      while (count >= ${group}) {
        ${Array.from({ length: count }, (_, i) => step(i)).join("\n")}
        src += ${16 * group};
        count -= ${group};
      }
      ${group === 1 ? "" : `if (count != 0) { ${Array.from({ length: words }, (_, i) => step(i)).join("\n")} }`}
      let best = ${finish};
      ${masks.join("\n")}
      return ${comparator}<${type}>(seed, ${lane}(best));
    }
  `;
}

export function streamWordExtrema(fn: FunctionDeclaration, prefix: string, mode: string,
  helpers: ReadonlyMap<string, Helper>, injected: readonly string[], shadowed: ReadonlySet<string>,
  definitions: string[], statement: (text: string) => Statement,
): WordStreamSetup[] {
  if (!(fn.body instanceof BlockStatement)) return [];
  const types = new Map(fn.signature.parameters.map(param => [param.name.text, param.type]));
  const scalarLocals = new Map<string, Scalar>();
  for (const param of fn.signature.parameters) {
    const type = scalarType(param.type);
    if (type) scalarLocals.set(param.name.text, type);
  }
  const result: WordStreamSetup[] = [];
  function scan(parent: BlockStatement, inherited: ReadonlyMap<string, Scalar>, hidden: ReadonlySet<string>): void {
    const scalarLocals = new Map(inherited);
    const hiddenParams = new Set(hidden);
    for (const loop of parent.statements) {
      if (loop instanceof VariableStatement) {
        for (const decl of loop.declarations) {
          scalarLocals.delete(decl.name.text);
          if (types.has(decl.name.text)) hiddenParams.add(decl.name.text);
          if (!(decl.flags & CommonFlags.Let)) continue;
          const value = decl.initializer;
          const type = decl.type ? scalarType(decl.type) :
            value instanceof CallExpression && name(value.expression) === "load" && value.typeArguments?.length === 1
              ? scalarType(value.typeArguments[0]) : undefined;
          if (type) scalarLocals.set(decl.name.text, type);
        }
        continue;
      }
      if (loop instanceof BlockStatement) scan(loop, scalarLocals, hiddenParams);
      if (loop instanceof IfStatement) {
        if (loop.ifTrue instanceof BlockStatement) scan(loop.ifTrue, scalarLocals, hiddenParams);
        if (loop.ifFalse instanceof BlockStatement) scan(loop.ifFalse, scalarLocals, hiddenParams);
      }
      if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement) ||
          !(loop.condition instanceof UnaryPostfixExpression) || loop.condition.operator !== Token.Minus_Minus)
        continue;
      const blocks = name(loop.condition.operand);
      if (!blocks || hiddenParams.has(blocks) || !simpleType(types.get(blocks), "u32")) continue;
      const statements = loop.body.statements;
      const last = statements.at(-1), penultimate = statements.at(-2);
      const step = last instanceof ExpressionStatement ? last.expression : undefined;
      const update = penultimate instanceof ExpressionStatement ? penultimate.expression : undefined;
      if (!(step instanceof BinaryExpression) || step.operator !== Token.Plus_Equals ||
          !(step.right instanceof IntegerLiteralExpression) || i64_to_f64(step.right.value) !== 16 ||
          !(update instanceof BinaryExpression) || update.operator !== Token.Equals) continue;
      const src = name(step.left), accumulator = name(update.left);
      const type = accumulator && scalarLocals.get(accumulator);
      if (!src || hiddenParams.has(src) || !simpleType(types.get(src), "usize") ||
          !accumulator || accumulator === blocks || !type) continue;
      let shape: Shape | undefined;
      const value = update.right;
      const helperName = value instanceof CallExpression ? name(value.expression) : undefined;
      const helper = helperName && !shadowed.has(helperName) ? helpers.get(helperName) : undefined;
      if (helper && value instanceof CallExpression && helper.type === type && !value.typeArguments?.length &&
          value.args.length === 2 && name(value.args[1 - helper.vectorParam]) === accumulator &&
          statements.length === 2) {
        const load = ordinaryLoad(value.args[helper.vectorParam]);
        if (load && name(load.args[0]) === src) shape = helper;
      } else {
        const first = statements[0];
        const decl = first instanceof VariableStatement && first.declarations.length === 1 ? first.declarations[0] : undefined;
        const load = decl?.initializer && ordinaryLoad(decl.initializer);
        if (decl && decl.flags & CommonFlags.Const && (!decl.type || simpleType(decl.type, "v128")) &&
            load && name(load.args[0]) === src && statements.length >= 3 && statements.length <= 25)
          shape = matchTree(statements.slice(1, -2), value, decl.name.text, accumulator, type, injected);
      }
      if (!shape) continue;
      const generated = prefix + "Extrema" + definitions.length;
      definitions.push(helperBody(prefix, generated, shape, mode));
      const run = `
          ${accumulator} = ${generated}(${src}, ${blocks}, ${accumulator});
          ${src} += usize(${blocks}) << 4;
      `;
      if (mode === "direct" || mode === "direct32") {
        // The proven loop only reads memory. An out-of-bounds word still
        // traps before any externally visible result can be committed.
        const fast = statement(`{ if (${blocks} != 0) { ${run} } ${blocks} = u32.MAX_VALUE; }`);
        const threads = Node.createIdentifierExpression("ASC_FEATURE_THREADS", loop.range);
        result.push({ loop, parent, replace: true, setup: Node.createIfStatement(threads, loop, fast, loop.range) });
      } else {
        result.push({ loop, parent, setup: statement(`
          if (!ASC_FEATURE_THREADS && sizeof<usize>() == 4 && ${blocks} >= 8 &&
              u64(${src}) + (u64(${blocks}) << 4) <= u64(memory.size()) << 16) {
            ${run}
            ${blocks} = 0;
          }
        `) });
      }
    }
  }
  scan(fn.body, scalarLocals, new Set());
  return result;
}
