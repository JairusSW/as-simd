import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, DoStatement, Expression, ExpressionStatement, ForStatement, FunctionDeclaration,
  IdentifierExpression, ImportStatement, IntegerLiteralExpression, Node, ParameterNode, PropertyAccessExpression,
  Source, Statement, Token, VariableDeclaration, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { genericLaneType, simpleType, walk } from "./source-tree.js";
import { packedPrefixLoop, type WordPrefixMode } from "./prefix-words.js";

const widths = new Map([["i8x16", 1], ["i16x8", 2], ["i32x4", 4], ["i64x2", 8]]);
const floatWidths = new Map([["f32x4", 4], ["f64x2", 8]]);
const reserved = new Set(["v128", ...widths.keys(), ...floatWidths.keys()]);

function intrinsic(expr: Expression): string | undefined {
  if (!(expr instanceof CallExpression) || !(expr.expression instanceof PropertyAccessExpression) ||
      !(expr.expression.expression instanceof IdentifierExpression)) return;
  return expr.expression.expression.text + "." + expr.expression.property.text;
}

function vectorWidth(expr: CallExpression, method: "add" | "shuffle" | "splat"): number | undefined {
  const op = intrinsic(expr);
  if (!op?.endsWith("." + method)) return;
  const ns = op.slice(0, -method.length - 1);
  if (ns === "v128") {
    const type = genericLaneType(expr);
    if (type && (method !== "add" || type[0] !== "f")) return Number(type.slice(1)) / 8;
    return;
  }
  if (expr.typeArguments?.length) return;
  return widths.get(ns) ?? (method !== "add" ? floatWidths.get(ns) : undefined);
}

function literal(expr: Expression): number | undefined {
  return expr instanceof IntegerLiteralExpression ? i64_to_f64(expr.value) : undefined;
}

function shuffle(expr: Expression) {
  if (!(expr instanceof CallExpression)) return;
  const width = vectorWidth(expr, "shuffle");
  if (!width || expr.args.length !== 16 / width + 2) return;
  const mask = expr.args.slice(2).map(literal);
  if (mask.every(index => index !== undefined && index >= 0 && index < 32 / width)) {
    const bytes = (mask as number[]).flatMap(index => Array.from({ length: width }, (_, i) => index * width + i));
    return { left: expr.args[0], right: expr.args[1], mask: bytes };
  }
  return undefined;
}

type Stage = {
  name: IdentifierExpression;
  target: VariableDeclaration | BinaryExpression;
  value: CallExpression;
};

function stage(block: BlockStatement, i: number): Stage | undefined {
  const statement = block.statements[i];
  if (statement instanceof VariableStatement && statement.declarations.length === 1) {
    const [decl] = statement.declarations;
    if ((decl.flags & (CommonFlags.Const | CommonFlags.Let)) &&
        (!decl.type || simpleType(decl.type, "v128")) && decl.initializer instanceof CallExpression)
      return { name: decl.name, target: decl, value: decl.initializer };
  } else if (statement instanceof ExpressionStatement) {
    const expr = statement.expression;
    if (expr instanceof BinaryExpression && expr.operator === Token.Equals &&
        expr.left instanceof IdentifierExpression && expr.right instanceof CallExpression)
      return { name: expr.left, target: expr, value: expr.right };
  }
  return undefined;
}

function replace(stage: Stage, value: Expression): void {
  if (stage.target instanceof VariableDeclaration) stage.target.initializer = value;
  else stage.target.right = value;
}

function zeroLiteral(expr: Expression | null): boolean {
  return expr instanceof CallExpression && !!vectorWidth(expr, "splat") &&
    expr.args.length === 1 && literal(expr.args[0]) === 0;
}

function reads(expr: Expression, name: string): boolean {
  return expr instanceof IdentifierExpression && expr.text === name;
}

function byteShuffle(left: Expression, right: Expression, mask: number[], context: CallExpression): CallExpression {
  const range = context.range;
  const target = Node.createPropertyAccessExpression(
    Node.createIdentifierExpression("i8x16", range), Node.createIdentifierExpression("shuffle", range), range);
  return Node.createCallExpression(target, null,
    [left, right, ...mask.map(index => Node.createIntegerLiteralExpression(i64_new(index), range))], range);
}

function zeroBytes(context: CallExpression): CallExpression {
  const range = context.range;
  const target = Node.createPropertyAccessExpression(
    Node.createIdentifierExpression("i8x16", range), Node.createIdentifierExpression("splat", range), range);
  return Node.createCallExpression(target, null, [Node.createIntegerLiteralExpression(i64_new(0), range)], range);
}

type PrefixShift = { call: CallExpression; argument: number; zero: Expression; input: Expression;
  offset: number; mask: number[] };
type PrefixMatch = {
  fn: FunctionDeclaration; block: BlockStatement; begin: number; end: number; first: Stage; last: Stage;
  input: Expression; carry: IdentifierExpression; stride: number; width: number; xor: boolean; carryLast: boolean;
  shifts: PrefixShift[]; references: ReadonlyMap<string, number>;
  binding: (expr: IdentifierExpression) => VariableDeclaration | undefined;
  zero: (expr: Expression) => boolean;
};

function visitPrefixes(source: Source, aliases: ReadonlyMap<string, string> | undefined,
  names: ReadonlySet<string>, visit: (match: PrefixMatch) => boolean, acceptCarryLast = false): number {
  if (!source.text.includes("shuffle")) return 0;
  if (aliases && [...aliases].some(([from, to]) => names.has(from) || names.has(to))) return 0;
  let shadowed = false;
  for (const stmt of source.statements) walk(stmt, node => {
    if (((node instanceof DeclarationStatement || node instanceof ParameterNode) && names.has(node.name.text)) ||
        (node instanceof ImportStatement && (names.has(node.namespaceName?.text ?? "") ||
          node.declarations?.some(decl => names.has(decl.name.text)))) ||
        (node instanceof FunctionDeclaration && node.typeParameters?.some(param => names.has(param.name.text))))
      shadowed = true;
  });
  if (shadowed) return 0;
  let rewrites = 0;
  for (const stmt of source.statements) {
    if (!(stmt instanceof FunctionDeclaration) || !stmt.body) continue;
    const references = new Map<string, number>();
    const parents = new WeakMap<Node, Node>();
    const locals = new Map<string, { declaration: VariableDeclaration; scope: BlockStatement } | undefined>(
      stmt.signature.parameters.map(param => [param.name.text, undefined]));
    let nested = false;
    walk(stmt.body, (node, parent) => {
      if (parent) parents.set(node, parent);
      if (node instanceof FunctionDeclaration) nested = true;
      if (node instanceof IdentifierExpression)
        references.set(node.text, (references.get(node.text) ?? 0) + 1);
      if (node instanceof VariableDeclaration) {
        const name = node.name.text;
        const scope = parent instanceof VariableStatement && parents.get(parent);
        locals.set(name, !locals.has(name) && scope instanceof BlockStatement ? { declaration: node, scope } : undefined);
      }
    });
    if (nested) continue;
    const binding = (expr: IdentifierExpression): VariableDeclaration | undefined => {
      const local = locals.get(expr.text);
      if (local && expr.range.start >= local.declaration.range.end && expr.range.end <= local.scope.range.end)
        return local.declaration;
      return undefined;
    };
    const zero = (expr: Expression): boolean => {
      if (!(expr instanceof IdentifierExpression)) return zeroLiteral(expr);
      const decl = binding(expr);
      return !!decl && (decl.flags & CommonFlags.Const) !== 0 && zeroLiteral(decl.initializer);
    };
    walk(stmt.body, block => {
      if (!(block instanceof BlockStatement)) return;
      for (let i = 0; i < block.statements.length; ++i) {
        const first = stage(block, i);
        if (!first) continue;
        const carryLast = acceptCarryLast && first.target instanceof VariableDeclaration && intrinsic(first.value) === "v128.load";
        const add = carryLast ? stage(block, i + 1)?.value : first.value;
        if (!add || add.args.length !== 2) continue;
        const xor = intrinsic(add) === "v128.xor" && !add.typeArguments?.length;
        const width = xor ? 1 : vectorWidth(add, "add");
        if (!width) continue;
        const sameOp = (step: CallExpression) => xor
          ? intrinsic(step) === "v128.xor" && !step.typeArguments?.length : width === vectorWidth(step, "add");
        const swap = add.args[1] instanceof IdentifierExpression;
        const input = add.args[swap ? 1 : 0];
        const incoming = shuffle(add.args[swap ? 0 : 1]);
        if (!incoming) continue;
        const stride = carryLast ? incoming.mask.findIndex(index => index >= 16) : 16 - incoming.mask[0];
        if (stride < width || stride > 8 || stride % width) continue;
        let carry: IdentifierExpression | undefined;
        if (!carryLast) {
          if (!zero(incoming.right) || !(incoming.left instanceof IdentifierExpression) || incoming.left.text === first.name.text ||
              !incoming.mask.every((index, lane) => lane < stride ? index === 16 - stride + lane : index >= 16)) continue;
          carry = incoming.left;
        }
        const mutable = first.target instanceof BinaryExpression ||
          stage(block, i + 1)?.target instanceof BinaryExpression;
        if (mutable && (first.target instanceof BinaryExpression
          ? !((binding(first.name)?.flags ?? 0) & CommonFlags.Let)
          : !(first.target.flags & CommonFlags.Let))) continue;
        let last = first, cursor = i;
        const shifts: PrefixShift[] = [];
        for (let offset = stride; offset < 16; offset *= 2) {
          if (!mutable && references.get(last.name.text) !== 3) break;
          const next = stage(block, cursor + 1);
          if (!next || next.name.text === carry?.text) break;
          if (mutable ? !(next.target instanceof BinaryExpression) || next.name.text !== first.name.text :
            !(next.target instanceof VariableDeclaration)) break;
          const step = next.value;
          if (!sameOp(step) || step.args.length !== 2) break;
          const argument = reads(step.args[0], last.name.text) ? 1 : reads(step.args[1], last.name.text) ? 0 : -1;
          const shifted = argument < 0 ? undefined : shuffle(step.args[argument]);
          if (!shifted || !zero(shifted.left) || !reads(shifted.right, last.name.text) ||
              !shifted.mask.every((index, lane) => lane < offset ? index < 16 : index === 16 + lane - offset)) break;
          shifts.push({ call: step, argument, zero: shifted.left, input: shifted.right, offset, mask: shifted.mask });
          last = next;
          ++cursor;
        }
        if (2 ** (cursor - i) * stride < 16) continue;
        if (carryLast) {
          const save = stage(block, cursor + 1);
          if (!save || !(save.target instanceof BinaryExpression) || !sameOp(save.value) ||
              save.value.args.length !== 2 || save.name.text === last.name.text) continue;
          const [left, right] = save.value.args;
          const repeat = reads(left, last.name.text) ? shuffle(right) : reads(right, last.name.text) ? shuffle(left) : undefined;
          if (!repeat || !reads(repeat.left, save.name.text) || !reads(repeat.right, save.name.text) ||
              !repeat.mask.every((index, lane) => index % 16 === 16 - stride + lane % stride)) continue;
          carry = save.name;
        }

        if (carry && visit({ fn: stmt, block, begin: i, end: cursor, first, last, input: carryLast ? first.value : input, carry,
          stride, width, xor, carryLast, shifts, references, binding, zero })) {
          rewrites++;
          i = cursor;
        }
      }
    });
  }
  return rewrites;
}

/** Keep the previous result off the critical path of a local inclusive scan. */
export function schedulePrefixCarries(source: Source, aliases?: ReadonlyMap<string, string>, contiguous = false,
  normalize = true): number {
  return visitPrefixes(source, aliases, reserved, ({ first, last, input, carry, stride, shifts }) => {
    // Adjacent assignments overwrite the accumulator before anything
    // else can read it. Repeat the previous block's last channel group.
    const add = first.value;
    replace(first, input);
    for (const { call, argument, zero, input, offset, mask } of shifts) {
      if (!contiguous && !normalize) continue;
      // Keep equivalent source forms visible to the constant hoister.
      // The optional contiguous mask can also lower to one extraction.
      const shifted = byteShuffle(normalize ? zeroBytes(call) : zero, input,
        contiguous ? mask.map((_, i) => 16 - offset + i) :
          normalize ? mask.map((index, i) => i < offset ? 0 : index) : mask, call);
      if (normalize) call.args = [call.args[1 - argument], shifted];
      else call.args[argument] = shifted;
    }
    const repeat = byteShuffle(carry, Node.createIdentifierExpression(carry.text, carry.range),
      Array.from({ length: 16 }, (_, lane) => 16 - stride + lane % stride), add);
    replace(last, Node.createCallExpression(add.expression, add.typeArguments, [last.value, repeat], add.range));
    return true;
  });
}

function bodyExpression(block: BlockStatement, index: number): Expression | undefined {
  const stmt = block.statements[index];
  return stmt instanceof ExpressionStatement ? stmt.expression : undefined;
}

type EmitPrefix = (src: string, dst: string, stride: number, width: number, xor: boolean, prefix: string) => string | undefined;
export type PackedPrefixProfile = WordPrefixMode | "profile";

function rewriteOrderedPrefixes(source: Source, aliases: ReadonlyMap<string, string> | undefined,
  names: ReadonlySet<string>, parse: (text: string) => Statement, emit: EmitPrefix): number {
  let prefix = "__as_simd_prefix";
  while (source.text.includes(prefix)) prefix += "_";
  let serial = 0;
  return visitPrefixes(source, aliases, names, ({ fn, block, begin, end, first, last, input, carry, stride,
    width, xor, carryLast, references, binding, zero }) => {
    if (!(fn.body instanceof BlockStatement) || block.statements.length !== end + 5) return false;
    const loop = fn.body.statements.find(stmt =>
      (stmt instanceof WhileStatement || stmt instanceof ForStatement || stmt instanceof DoStatement) && stmt.body === block);
    if (!(loop instanceof WhileStatement || loop instanceof ForStatement || loop instanceof DoStatement)) return false;
    const carried = binding(carry);
    if (references.get(carry.text) !== (carryLast ? 5 : 4) || !carried?.initializer || !(carried.flags & CommonFlags.Let) ||
        !zero(carried.initializer)) return false;
    const beforeLoop = fn.body.statements.find(stmt =>
      stmt instanceof VariableStatement && stmt.declarations.length === 1 && stmt.declarations[0] === carried);
    if (!beforeLoop) return false;

    // The block starts with a load, either in the first stage itself or
    // in the declaration immediately before the first assignment.
    let load: Expression | null = input;
    if (begin === 1 && first.target instanceof BinaryExpression && reads(input, first.name.text)) {
      const lead = block.statements[0];
      if (!(lead instanceof VariableStatement) || lead.declarations.length !== 1 ||
          lead.declarations[0] !== binding(first.name)) return false;
      load = lead.declarations[0].initializer;
    } else if (begin !== 0) return false;
    if (!(load instanceof CallExpression) || intrinsic(load) !== "v128.load" ||
        load.typeArguments?.length || load.args.length !== 1 || !(load.args[0] instanceof IdentifierExpression)) return false;
    const src = load.args[0].text;
    const save = bodyExpression(block, end + 1);
    if (!carryLast && (!(save instanceof BinaryExpression) || save.operator !== Token.Equals ||
        !reads(save.left, carry.text) || !reads(save.right, last.name.text))) return false;
    const write = bodyExpression(block, end + 2);
    if (!(write instanceof CallExpression) || intrinsic(write) !== "v128.store" || write.typeArguments?.length ||
        write.args.length !== 2 || !(write.args[0] instanceof IdentifierExpression) ||
        !reads(write.args[1], carry.text)) return false;
    const dst = write.args[0].text;
    const params = fn.signature.parameters;
    if (src === dst || !params.some(p => p.name.text === src && simpleType(p.type, "usize")) ||
        !params.some(p => p.name.text === dst && simpleType(p.type, "usize")) ||
        [src, dst].some(name => !unshadowedParameter(fn, name))) return false;
    const advance = (expr: Expression | undefined, name: string) => expr instanceof BinaryExpression &&
      expr.operator === Token.Plus_Equals && reads(expr.left, name) && literal(expr.right) === 16;
    const one = bodyExpression(block, end + 3), two = bodyExpression(block, end + 4);
    if (!(advance(one, src) && advance(two, dst) || advance(one, dst) && advance(two, src))) return false;

    const text = emit(src, dst, stride, width, xor, `${prefix}${serial}_`);
    if (!text) return false;
    const replacement = parse(text);
    if (!(replacement instanceof BlockStatement)) return false;
    serial++;
    const [state, iteration] = replacement.statements;
    loop.body = iteration;
    // Keep the loop's original condition, increment and lexical scope.
    fn.body.statements = fn.body.statements.map(stmt => stmt === beforeLoop ? state : stmt);
    const zeroDecl = carried.initializer instanceof IdentifierExpression ? binding(carried.initializer) : undefined;
    if (zeroDecl?.initializer && zeroLiteral(zeroDecl.initializer)) {
      let used = false;
      walk(fn.body, node => {
        if (node !== zeroDecl.name && node instanceof IdentifierExpression && node.text === zeroDecl.name.text) used = true;
      });
      if (!used) {
        const zeroStatement = fn.body.statements.find(stmt =>
          stmt instanceof VariableStatement && stmt.declarations.length === 1 && stmt.declarations[0] === zeroDecl);
        if (zeroStatement) fn.body.statements = fn.body.statements.filter(stmt => stmt !== zeroStatement);
      }
    }
    return true;
  }, true);
}

/** Replace a complete ordered vector loop without importing a vector fallback. */
export function schedulePackedPrefixCarries(source: Source, aliases: ReadonlyMap<string, string> | undefined,
  mode: PackedPrefixProfile, lanes: string, parse: (text: string) => Statement): number {
  const names = new Set([...reserved, "load", "store", "u64", "usize"]);
  // The high store checks the full span before any low bytes change.
  return rewriteOrderedPrefixes(source, aliases, names, parse, (src, dst, stride, width, xor, prefix) => {
    const measured = stride === 1 || stride === 4 && width <= 2 ? "independent" :
      stride === 3 && !xor ? "shift" : undefined;
    const schedule = mode === "profile" ? measured : mode;
    return schedule ? packedPrefixLoop(src, dst, stride, width, xor, schedule, lanes, prefix) : undefined;
  });
}

/** Compute the next carry from the local scan, independently of the store value. */
export function scheduleNativePrefixCarries(source: Source, aliases: ReadonlyMap<string, string> | undefined,
  mode: "mixed" | "vector" | "v8" | "jsc", parse: (text: string) => Statement): number {
  const names = new Set([...reserved, "u32", "u64", "usize", "i8", "i16", "i32", "i64"]);
  return rewriteOrderedPrefixes(source, aliases, names, parse, (src, dst, stride, width, xor, prefix) => {
    if (16 % stride) return;
    const measuredGroup = stride === 4 && width <= 2;
    if (mode === "v8" && !measuredGroup || mode === "jsc" && stride !== 1 && !measuredGroup) return;
    const local = prefix + "Local", carry = prefix + "Carry", total = prefix + "Total";
    const op = xor ? "v128.xor" : `i${width * 8}x${16 / width}.add`;
    const lanes = `i${stride * 8}x${16 / stride}`;
    const scan: string[] = [];
    for (let offset = stride; offset < 16; offset *= 2) {
      const mask = Array.from({ length: 16 }, (_, i) => i < offset ? 0 : 16 + i - offset);
      scan.push(`${local} = ${op}(${local}, i8x16.shuffle(i8x16.splat(0), ${local}, ${mask}));`);
    }
    const mask = Array.from({ length: 16 }, (_, i) => 16 - stride + i % stride);
    let type = "v128", initial = "i8x16.splat(0)", broadcast = carry;
    let localTotal = `i8x16.shuffle(${local}, ${local}, ${mask})`;
    let next = `${op}(${carry}, ${total})`;
    if (mode === "mixed") {
      type = stride === 8 ? "u64" : "u32";
      initial = "0";
      broadcast = `${lanes}.splat(<i${stride * 8}>${carry})`;
      const extract = `${lanes}.extract_lane${stride < 4 ? "_u" : ""}`;
      localTotal = `<${type}>${extract}(${local}, ${16 / stride - 1})`;
      next = xor ? `${carry} ^ ${total}` : `${carry} + ${total}`;
      if (!xor && stride !== width) {
        // Mask the high bit of each lane before the packed sum. Restore
        // its parity afterwards so carries never enter an adjacent lane.
        let high = 0n;
        for (let bit = width * 8 - 1; bit < stride * 8; bit += width * 8) high |= 1n << BigInt(bit);
        const highMask = `0x${high.toString(16)}`;
        next = `((${carry} & ~${highMask}) + (${total} & ~${highMask})) ^ ((${carry} ^ ${total}) & ${highMask})`;
      }
    }
    return `{
      let ${carry}: ${type} = ${initial};
      {
        let ${local} = v128.load(${src});
        ${scan.join("\n")}
        const ${total} = ${localTotal};
        const ${prefix}Output = ${op}(${local}, ${broadcast});
        ${carry} = ${next};
        v128.store(${dst}, ${prefix}Output);
        ${src} += 16;
        ${dst} += 16;
      }
    }`;
  });
}

function unshadowedParameter(fn: FunctionDeclaration, name: string): boolean {
  let shadowed = false;
  walk(fn.body!, node => {
    if (node instanceof VariableDeclaration && node.name.text === name) shadowed = true;
  });
  return !shadowed;
}
