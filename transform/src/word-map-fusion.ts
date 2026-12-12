import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, Expression,
  ExpressionStatement, FloatLiteralExpression, ForStatement, FunctionDeclaration,
  IdentifierExpression, IfStatement, IntegerLiteralExpression, Node, Statement, Token,
  UnaryPostfixExpression, UnaryPrefixExpression, VariableDeclaration, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

export type WordMapLoad = { argument: number; step: number; word: string };
export type WordMapStore = {
  types: string[];
  steps: string[];
  loads: WordMapLoad[];
  store: string;
};

function name(expr: Expression | null): string | undefined {
  return expr instanceof IdentifierExpression ? expr.text : undefined;
}

function literal(expr: Expression | null, value: number): boolean {
  return expr instanceof IntegerLiteralExpression && i64_to_f64(expr.value) === value;
}

function oneDeclaration(stmt: Statement | null): VariableDeclaration | undefined {
  return stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
}

function scalarLiteral(expr: Expression): boolean {
  if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus) expr = expr.operand;
  return expr instanceof IntegerLiteralExpression || expr instanceof FloatLiteralExpression;
}

function mapLoop(loop: Statement, pointers: ReadonlySet<string>, bounds: ReadonlySet<string>,
  stores: ReadonlyMap<CallExpression, WordMapStore>) {
  if (!(loop instanceof ForStatement) || !(loop.body instanceof BlockStatement) || loop.body.statements.length !== 2)
    return;
  const index = oneDeclaration(loop.initializer);
  if (!index || !simpleType(index.type ?? undefined, "u32") || !literal(index.initializer, 0)) return;
  const i = index.name.text;
  const { condition, incrementor } = loop;
  if (!(condition instanceof BinaryExpression) || condition.operator !== Token.LessThan || name(condition.left) !== i ||
      !((incrementor instanceof UnaryPostfixExpression || incrementor instanceof UnaryPrefixExpression) &&
        incrementor.operator === Token.Plus_Plus && name(incrementor.operand) === i)) return;
  const blocks = name(condition.right);
  if (blocks === undefined || !bounds.has(blocks)) return;
  const [offset, statement] = loop.body.statements;
  const declaration = oneDeclaration(offset);
  const shift = declaration?.initializer;
  if (!(shift instanceof BinaryExpression) || shift.operator !== Token.LessThan_LessThan || !literal(shift.right, 4) ||
      !(shift.left instanceof CallExpression) || name(shift.left.expression) !== "usize" ||
      shift.left.typeArguments?.length || shift.left.args.length !== 1 || name(shift.left.args[0]) !== i ||
      !(declaration!.flags & CommonFlags.Const)) return;
  const pointer = (expr: Expression) => {
    if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus ||
        name(expr.right) !== declaration!.name.text) return;
    const p = name(expr.left);
    return p !== undefined && pointers.has(p) ? p : undefined;
  };
  const call = statement instanceof ExpressionStatement ? statement.expression : undefined;
  if (!(call instanceof CallExpression)) return;
  const store = stores.get(call);
  if (!store) return;
  const dst = pointer(call.args[0]);
  if (!dst) return;
  const scalars: Expression[] = [];
  const sources = new Map<number, string>();
  const loadArguments = new Set(store.loads.map(load => load.argument));
  for (let arg = 1; arg < call.args.length; arg++) {
    const expr = call.args[arg];
    if (!loadArguments.has(arg)) {
      if (!scalarLiteral(expr)) return;
      scalars.push(expr);
      continue;
    }
    const src = pointer(expr);
    if (!src) return;
    sources.set(arg, src);
  }
  return { blocks, dst, store, sources, scalars };
}

/** Interleave word stores after proving that neither output changes any input. */
export function fuseWordMaps(fn: FunctionDeclaration, stores: ReadonlyMap<CallExpression, WordMapStore>,
  prefix: string, definitions: string[], parse: (text: string) => Statement): void {
  if (stores.size < 2 || !(fn.body instanceof BlockStatement)) return;
  const pointers = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "usize")).map(p => p.name.text));
  const bounds = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "u32")).map(p => p.name.text));
  // Pointer and count parameters must resolve to the original definitions.
  walk(fn.body, node => {
    if (node instanceof VariableDeclaration) {
      pointers.delete(node.name.text);
      bounds.delete(node.name.text);
    }
  });
  const body = fn.body.statements;
  for (let index = 0; index + 1 < body.length; index++) {
    const first = mapLoop(body[index], pointers, bounds, stores);
    const second = first && mapLoop(body[index + 1], pointers, bounds, stores);
    if (!first || !second || first.blocks !== second.blocks || first.dst === second.dst) continue;
    const firstInputs = new Set(first.sources.values());
    const secondInputs = [...second.sources.values()];
    if (!secondInputs.some(src => firstInputs.has(src))) continue;
    const inputs = new Set([...firstInputs, ...secondInputs]);
    if (inputs.has(first.dst) || inputs.has(second.dst)) continue;
    const tag = `${prefix}Map${definitions.length}`;
    const span = `${tag}Span`, limit = `${tag}Limit`, offset = `${tag}Offset`, i = `${tag}Index`;
    const end = (pointer: string) => `u64(${pointer}) + ${span}`;
    const disjoint = (a: string, d: string) => `((${end(a)}) <= u64(${d}) || (${end(d)}) <= u64(${a}))`;
    const checks = [...inputs, first.dst, second.dst].map(pointer => `(${end(pointer)}) <= ${limit}`);
    checks.push(disjoint(first.dst, second.dst));
    const cached = new Map([...inputs].map((src, n) => [src, `${tag}Input${n}`]));
    const loads = [...cached].map(([src, loc]) =>
      `const ${loc}Lo = ${prefix}.low(${src} + ${offset});\nconst ${loc}Hi = ${prefix}.high(${src} + ${offset});`);
    const calls: string[] = [];
    const stages = [first, second];
    for (const [stage, map] of stages.entries()) {
      for (const src of inputs) checks.push(disjoint(map.dst, src));
      const steps = map.store.steps.slice();
      const params = ["p0: usize"], args = [`${map.dst} + ${offset}`];
      for (const load of map.store.loads) {
        const p = `p${load.argument}`;
        steps[load.step] = `const ${load.word}lo = ${p}Lo; const ${load.word}hi = ${p}Hi; ${prefix}.remember(${load.word}hi);`;
      }
      for (let arg = 1; arg < map.store.types.length; arg++) {
        const p = `p${arg}`, src = map.sources.get(arg);
        if (src === undefined) {
          params.push(`${p}: ${map.store.types[arg]}`);
          args.push(`${tag}Scalar`);
        } else {
          params.push(`${p}Lo: u64`, `${p}Hi: u64`);
          args.push(`${cached.get(src)}Lo`, `${cached.get(src)}Hi`);
        }
      }
      const helper = `${tag}Stage${stage}`;
      definitions.push(`@inline function ${helper}(${params.join(", ")}): void { ${steps.join("\n")} ${map.store.store} }`);
      calls.push(`${helper}(${args.join(", ")});`);
    }
    const wrapper = parse(`{
      const ${span} = u64(${first.blocks}) << 4;
      const ${limit} = u64(memory.size()) << 16;
      if (${checks.join(" && ")}) {
        for (let ${i}: u32 = 0; ${i} < ${first.blocks}; ${i}++) {
          const ${offset} = usize(${i}) << 4;
          ${loads.join("\n")}
          ${calls.join("\n")}
        }
      }
    }`) as BlockStatement;
    const branch = wrapper.statements[2] as IfStatement;
    walk(branch.ifTrue, node => {
      if (!(node instanceof CallExpression)) return;
      const stage = stages.findIndex((_, index) => name(node.expression) === `${tag}Stage${index}`);
      if (stage < 0) return;
      let next = 0;
      node.args = node.args.map(arg => name(arg) === `${tag}Scalar` ? stages[stage].scalars[next++] : arg);
    });
    branch.ifFalse = Node.createBlockStatement(body.slice(index, index + 2), body[index].range);
    body.splice(index, 2, wrapper);
  }
}
