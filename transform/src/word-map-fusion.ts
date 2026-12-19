import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, Expression,
  ExpressionStatement, FloatLiteralExpression, ForStatement, FunctionDeclaration,
  IdentifierExpression, IfStatement, IntegerLiteralExpression, Node, ParenthesizedExpression,
  PropertyAccessExpression, Statement, Token,
  UnaryPostfixExpression, UnaryPrefixExpression, VariableDeclaration, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
import { simdTarget } from "./target.js";
import { wordLaneRead } from "./word-scalar-reads.js";
import type { WordHelper } from "./word-helpers.js";

export type WordMapLoad = { argument: number; step: number; word: string };
export type PackedMapLoad = { argument: number; offset: number };
export type WordMapStore = {
  types: string[];
  steps: string[];
  loads: WordMapLoad[];
  store: string;
  result: string;
  signedSaturation: boolean;
  operator?: string;
  maskedBlend?: "luma" | "pcm";
  packedLoads?: PackedMapLoad[];
};

function name(expr: Expression | null): string | undefined {
  return expr instanceof IdentifierExpression ? expr.text : undefined;
}

function literal(expr: Expression | null, value: number): boolean {
  return expr instanceof IntegerLiteralExpression && i64_to_f64(expr.value) === value;
}

function usizeLiteral(expr: Expression | null, value: number): boolean {
  while (expr instanceof ParenthesizedExpression) expr = expr.expression;
  return expr instanceof CallExpression && name(expr.expression) === "usize" &&
    !expr.typeArguments?.length && expr.args.length === 1 && literal(expr.args[0], value);
}

function oneDeclaration(stmt: Statement | null): VariableDeclaration | undefined {
  return stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
}

function scalarLiteral(expr: Expression): boolean {
  if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus) expr = expr.operand;
  return expr instanceof IntegerLiteralExpression || expr instanceof FloatLiteralExpression;
}

export function wordMapOffset(expr: Expression | null | undefined, index?: string, shift = 4): boolean {
  while (expr instanceof ParenthesizedExpression) expr = expr.expression;
  if (!(expr instanceof BinaryExpression)) return false;
  let cast: Expression;
  if (expr.operator === Token.LessThan_LessThan && literal(expr.right, shift)) cast = expr.left;
  else if (expr.operator === Token.Asterisk && literal(expr.right, 1 << shift)) cast = expr.left;
  // A bare literal on the left can infer i32 and narrow the usize operand on memory64.
  else if (expr.operator === Token.Asterisk && usizeLiteral(expr.left, 1 << shift)) cast = expr.right;
  else return false;
  while (cast instanceof ParenthesizedExpression) cast = cast.expression;
  if (!(cast instanceof CallExpression) || name(cast.expression) !== "usize" ||
      cast.typeArguments?.length || cast.args.length !== 1) return false;
  const cursor = name(cast.args[0]);
  return cursor !== undefined && (index === undefined || cursor === index);
}

function shiftedPointer(expr: Expression, index: string, shift: number, pointers: ReadonlySet<string>, offset?: string) {
  if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus) return;
  for (const [base, part] of [[expr.left, expr.right], [expr.right, expr.left]]) {
    let delta = part;
    while (delta instanceof ParenthesizedExpression) delta = delta.expression;
    const p = name(base);
    if (p && pointers.has(p) && (wordMapOffset(delta, index, shift) || offset !== undefined && name(delta) === offset))
      return p;
  }
  return undefined;
}

function byteStridePointer(expr: Expression, index: string, pointers: ReadonlySet<string>, offset?: string) {
  if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus) return;
  for (const [base, part] of [[expr.left, expr.right], [expr.right, expr.left]]) {
    let delta = part;
    while (delta instanceof ParenthesizedExpression) delta = delta.expression;
    const p = name(base);
    if (p && pointers.has(p) && (name(delta) === index || offset !== undefined && name(delta) === offset))
      return p;
  }
  return undefined;
}

export function wordFor(loop: Statement, allowSingleStore = false, allowRange = false, allowByteStride = false,
  allowSignedZero = false) {
  if (!(loop instanceof ForStatement) || !(loop.body instanceof BlockStatement ||
      allowSingleStore && loop.body instanceof ExpressionStatement)) return;
  const index = oneDeclaration(loop.initializer);
  if (!index || !(index.flags & CommonFlags.Let)) return;
  const i = index.name.text;
  const { condition, incrementor } = loop;
  const byteStride = allowByteStride && incrementor instanceof BinaryExpression &&
    incrementor.operator === Token.Plus_Equals && name(incrementor.left) === i && literal(incrementor.right, 16);
  const first = allowRange ? name(index.initializer) : undefined;
  const signedZero = allowSignedZero && literal(index.initializer, 0) &&
    (!index.type || simpleType(index.type, "i32"));
  const type: "i32" | "u32" | "usize" | undefined = simpleType(index.type ?? undefined, "u32") ? "u32" :
    byteStride && simpleType(index.type ?? undefined, "usize") ? "usize" :
    signedZero || (byteStride || first !== undefined) && simpleType(index.type ?? undefined, "i32") ? "i32" : undefined;
  if (!type || first === undefined && !literal(index.initializer, 0)) return;
  if (!(condition instanceof BinaryExpression) || condition.operator !== Token.LessThan || name(condition.left) !== i ||
      !byteStride && !((incrementor instanceof UnaryPostfixExpression || incrementor instanceof UnaryPrefixExpression) &&
        incrementor.operator === Token.Plus_Plus && name(incrementor.operand) === i)) return;
  const blocks = name(condition.right);
  if (blocks === undefined) return;
  return { i, blocks, first, type, byteStride,
    statements: loop.body instanceof BlockStatement ? loop.body.statements : [loop.body] };
}

function mapLoop(loop: Statement, pointers: ReadonlySet<string>, bounds: ReadonlySet<string>,
  stores: ReadonlyMap<CallExpression, WordMapStore>, packedBounds = bounds) {
  const form = wordFor(loop, true, false, true);
  if (!form || form.byteStride && form.type !== "usize" || form.blocks === form.i || form.statements.length < 1 ||
      form.statements.length > 3) return;
  const { i, blocks, byteStride, statements } = form;
  const inline = statements.length === 1;
  const statement = statements[statements.length - 1];
  const declaration = inline ? undefined : oneDeclaration(statements[0]);
  if (!inline && (!declaration || !(declaration.flags & CommonFlags.Const) ||
      !(byteStride ? name(declaration.initializer) === i : wordMapOffset(declaration.initializer, i)))) return;
  const pointer = (expr: Expression) => {
    if (inline) return byteStride ? byteStridePointer(expr, i, pointers) : shiftedPointer(expr, i, 4, pointers);
    if (!(expr instanceof BinaryExpression) || expr.operator !== Token.Plus) return;
    const left = name(expr.left), right = name(expr.right);
    const p = right === declaration!.name.text ? left : left === declaration!.name.text ? right : undefined;
    return p !== undefined && p !== i && p !== declaration!.name.text && pointers.has(p) ? p : undefined;
  };
  const call = statement instanceof ExpressionStatement ? statement.expression : undefined;
  if (!(call instanceof CallExpression)) return;
  const store = stores.get(call);
  if (!store || !(store.packedLoads ? packedBounds : bounds).has(form.blocks)) return;
  const dst = pointer(call.args[0]);
  if (!dst) return;
  const scalars: Expression[] = [];
  const sources = new Map<number, string>();
  const loadArguments = new Set(store.loads.map(load => load.argument));
  const packed = store.packedLoads;
  if (packed && byteStride) return;
  let inputShift = 4;
  let inputOffset: string | undefined;
  if (packed) {
    inputShift = packed.length === 2 ? 5 : packed.length === 4 ? 6 : 0;
    if (!inputShift || packed.some((load, i) => load.offset !== i * 16)) return;
    for (const load of packed) loadArguments.add(load.argument);
  }
  if (statements.length === 3) {
    const source = oneDeclaration(statements[1]);
    if (!packed || !source || !(source.flags & CommonFlags.Const) ||
        !wordMapOffset(source.initializer, i, inputShift) || source.name.text === declaration?.name.text ||
        pointers.has(source.name.text)) return;
    inputOffset = source.name.text;
  }
  for (let arg = 1; arg < call.args.length; arg++) {
    const expr = call.args[arg];
    if (!loadArguments.has(arg)) {
      if (!scalarLiteral(expr)) return;
      scalars.push(expr);
      continue;
    }
    const src = packed ? shiftedPointer(expr, i, inputShift, pointers, inputOffset) : pointer(expr);
    if (!src) return;
    sources.set(arg, src);
  }
  if (packed && new Set(sources.values()).size !== 1) return;
  return { blocks, byteStride, dst, store, sources, scalars, inputShift };
}

type LaneCount = { width: 8 | 16; equal: boolean; absolute: boolean; bound: string };
type MapCount = { blocks: string; pointer: string; total: string; mask?: string; lanes?: LaneCount };

export function wordCall(expr: Expression | null, ns: string, method: string, args: number): CallExpression | undefined {
  if (expr instanceof CallExpression && !expr.typeArguments?.length && expr.args.length === args &&
      expr.expression instanceof PropertyAccessExpression && name(expr.expression.expression) === ns &&
      expr.expression.property.text === method) return expr;
  return undefined;
}

function wordPopulation(expr: Expression, parameter: string, injected: readonly string[]): boolean {
  while (expr instanceof ParenthesizedExpression) expr = expr.expression;
  if (!(expr instanceof CallExpression) || name(expr.expression) !== "u32" ||
      expr.typeArguments?.length || expr.args.length !== 1) return false;
  const sum = expr.args[0];
  if (!(sum instanceof BinaryExpression) || sum.operator !== Token.Plus) return false;
  let lanes = 0;
  for (const term of [sum.left, sum.right]) {
    if (!(term instanceof CallExpression) || name(term.expression) !== "popcnt" || term.args.length !== 1 ||
        (term.typeArguments?.length && (term.typeArguments.length !== 1 ||
          !["i64", "u64"].some(type => simpleType(term.typeArguments![0], type))))) return false;
    const arg = term.args[0];
    const lane = arg instanceof CallExpression && wordLaneRead(arg, injected);
    if (!lane || (lane.type !== "i64" && lane.type !== "u64") || name(lane.input) !== parameter) return false;
    lanes |= 1 << lane.lane;
  }
  return lanes === 3;
}

function laneCount(expr: Expression, injected: readonly string[]) {
  if (!(expr instanceof CallExpression) || name(expr.expression) !== "popcnt" || expr.args.length !== 1 ||
      expr.typeArguments?.length) return;
  for (const width of [8, 16] as const) {
    const ns = width === 8 ? "i8x16" : "i16x8";
    if (!injected.includes(ns)) continue;
    const mask = wordCall(expr.args[0], ns, "bitmask", 1);
    if (!mask) continue;
    const eq = wordCall(mask.args[0], ns, "eq", 2);
    const predicate = eq ?? wordCall(mask.args[0], ns, "gt_u", 2);
    if (!predicate) continue;
    const left = eq && wordCall(predicate.args[0], ns, "splat", 1);
    const splat = left || wordCall(predicate.args[1], ns, "splat", 1);
    let bound = splat?.args[0];
    const negative = bound instanceof UnaryPrefixExpression && bound.operator === Token.Minus;
    if (negative && bound instanceof UnaryPrefixExpression) bound = bound.operand;
    if (!(bound instanceof IntegerLiteralExpression)) continue;
    const value = i64_to_f64(bound.value) * (negative ? -1 : 1);
    if (!Number.isSafeInteger(value) || Math.abs(value) > 65535) continue;
    const bits = BigInt(width);
    const broadcast = BigInt.asUintN(width, BigInt(value)) * (0xffffffffffffffffn / ((1n << bits) - 1n));
    const operand = predicate.args[left ? 1 : 0];
    const absolute = wordCall(operand, ns, "abs", 1);
    return { input: absolute?.args[0] ?? operand,
      lanes: { width, equal: !!eq, absolute: !!absolute, bound: `0x${broadcast.toString(16)}` } };
  }
  return undefined;
}

/** Capture the original count loop before portable vector lowering changes its calls. */
export function wordMapCounts(fn: FunctionDeclaration, injected: readonly string[],
  helpers: ReadonlyMap<string, WordHelper>, bindings: ReadonlySet<string>, packedCounts: boolean): Map<Statement, MapCount> {
  const counts = new Map<Statement, MapCount>();
  if (!(fn.body instanceof BlockStatement) || !injected.includes("v128")) return counts;
  for (const loop of fn.body.statements) {
    const form = wordFor(loop);
    if (!form || form.blocks === form.i || form.statements.length > 3) continue;
    const statements = form.statements.slice();
    const first = oneDeclaration(statements[0] ?? null);
    let offset: string | undefined;
    if (first && first.flags & CommonFlags.Const && wordMapOffset(first.initializer, form.i)) {
      offset = first.name.text;
      if (offset === form.i) continue;
      statements.shift();
    }
    const value = statements.length === 2 ? oneDeclaration(statements.shift()!) : undefined;
    const update = statements[0] instanceof ExpressionStatement ? statements[0].expression : undefined;
    if (statements.length !== 1 || !(update instanceof BinaryExpression) || update.operator !== Token.Plus_Equals) continue;
    const total = name(update.left);
    if (!total || total === form.i || total === offset || total === value?.name.text) continue;
    let input: Expression | null;
    let lanes: LaneCount | undefined;
    if (value) {
      if (!(value.flags & CommonFlags.Const)) continue;
      const predicate = packedCounts && !bindings.has("popcnt") ? laneCount(update.right, injected) : undefined;
      if (predicate && name(predicate.input) === value.name.text) lanes = predicate.lanes;
      else if (!wordPopulation(update.right, value.name.text, injected)) continue;
      input = value.initializer;
    } else {
      const call = update.right;
      if (!(call instanceof CallExpression) || call.args.length !== 1 || call.typeArguments?.length) continue;
      const target = name(call.expression);
      const helper = target && !bindings.has(target) ? helpers.get(target) : undefined;
      const predicate = packedCounts && !bindings.has("popcnt") ? laneCount(call, injected) : undefined;
      if (predicate) {
        input = predicate.input;
        lanes = predicate.lanes;
      } else {
        if (!helper || helper.params.length !== 1 || helper.writes.length ||
            !wordPopulation(helper.result, helper.params[0], injected)) continue;
        input = call.args[0];
      }
    }
    let mask: string | undefined;
    const and = !lanes && injected.includes("i8x16") && wordCall(input, "v128", "and", 2);
    if (and) {
      const left = wordCall(and.args[0], "i8x16", "splat", 1);
      const splat = left ?? wordCall(and.args[1], "i8x16", "splat", 1);
      const maskValue = splat?.args[0];
      if (!(maskValue instanceof IntegerLiteralExpression)) continue;
      const byte = i64_to_f64(maskValue.value);
      if (byte < 0 || byte > 127) continue;
      mask = `0x${(BigInt(byte) * 0x0101010101010101n).toString(16)}`;
      input = and.args[left ? 1 : 0];
    }
    const load = wordCall(input, "v128", "load", 1);
    if (!load) continue;
    const address = load.args[0];
    if (!(address instanceof BinaryExpression) || address.operator !== Token.Plus) continue;
    const isOffset = (arg: Expression) => {
      while (arg instanceof ParenthesizedExpression) arg = arg.expression;
      return offset !== undefined ? name(arg) === offset : wordMapOffset(arg, form.i);
    };
    const pointer = isOffset(address.right) ? name(address.left) :
      isOffset(address.left) ? name(address.right) : undefined;
    if (pointer && pointer !== form.i && pointer !== offset && pointer !== value?.name.text)
      counts.set(loop, { blocks: form.blocks, pointer, total, mask, lanes });
  }
  return counts;
}

/** Share loads, forward results and eliminate overwritten stores in guarded map groups. */
export function fuseWordMaps(fn: FunctionDeclaration, stores: ReadonlyMap<CallExpression, WordMapStore>,
  prefix: string, definitions: string[], parse: (text: string) => Statement,
  counts?: ReadonlyMap<Statement, MapCount>, joinMaps = true): boolean {
  if (!(fn.body instanceof BlockStatement) || (!counts?.size && (!joinMaps || stores.size < 2))) return false;
  const pointers = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "usize")).map(p => p.name.text));
  const bounds = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "u32")).map(p => p.name.text));
  const engine = process.env["AS_SIMD_ENGINE"];
  const exactInputMode = process.env["AS_SIMD_WORD_MAP_EXACT_INPUTS"];
  const tuneExactInputs = exactInputMode === undefined && simdTarget() === "arm64" &&
    (engine === "v8" || engine === "jsc" || engine === "wago");
  const avoidLongSaturation = process.env["AS_SIMD_WORD_MAP_FUSION"] === undefined && simdTarget() === "arm64" &&
    (engine === "v8" || engine === "jsc");
  const selectiveX64 = process.env["AS_SIMD_WORD_MAP_FUSION"] === undefined &&
    simdTarget() === "x64" && engine === "v8";
  const selectiveWagoByte = process.env["AS_SIMD_WORD_MAP_FUSION"] === undefined &&
    simdTarget() === "arm64" && engine === "wago";
  const selectiveWagoX64 = process.env["AS_SIMD_WORD_MAP_FUSION"] === undefined &&
    simdTarget() === "x64" && engine === "wago";
  // Pointer and count parameters must resolve to the original definitions.
  const localDefinitions = new Map<string, number>();
  walk(fn.body, node => {
    if (node instanceof VariableDeclaration) {
      pointers.delete(node.name.text);
      bounds.delete(node.name.text);
      localDefinitions.set(node.name.text, (localDefinitions.get(node.name.text) ?? 0) + 1);
    }
  });
  const packedBounds = new Set(bounds);
  const body = fn.body.statements;
  let fusedCount = false;
  for (let index = 0; index + 1 < body.length; index++) {
    const local = oneDeclaration(body[index]);
    const init = local?.initializer;
    if (local && init instanceof BinaryExpression && local.flags & CommonFlags.Const &&
        (!local.type || simpleType(local.type, "u32")) && localDefinitions.get(local.name.text) === 1 &&
        init.operator === Token.GreaterThan_GreaterThan && bounds.has(name(init.left) ?? "") &&
        (literal(init.right, 1) || literal(init.right, 2))) packedBounds.add(local.name.text);
    const first = mapLoop(body[index], pointers, bounds, stores, packedBounds);
    if (!first) continue;
    const packed = first.store.packedLoads;
    const inputs = new Set(first.sources.values());
    const stages = [first];
    const outputs = new Set([first.dst]);
    const forwarded = new Set<string>();
    for (let i = index + 1; !packed && joinMaps && i < body.length && stages.length < 4; i++) {
      const next = mapLoop(body[i], pointers, bounds, stores);
      if (!next || next.store.packedLoads || next.blocks !== first.blocks || next.byteStride !== first.byteStride ||
          (inputs.has(next.dst) && !outputs.has(next.dst))) break;
      const sources = [...next.sources.values()];
      if (!sources.some(src => inputs.has(src) || outputs.has(src))) break;
      for (const src of sources) {
        if (outputs.has(src)) forwarded.add(src);
        else inputs.add(src);
      }
      outputs.add(next.dst);
      stages.push(next);
    }
    const following = index + stages.length;
    const candidate = counts?.get(body[following + 1]);
    const seed = candidate && oneDeclaration(body[following]);
    const count = !first.byteStride && candidate && (!candidate.lanes || packed) && seed?.name.text === candidate.total &&
      seed.flags & CommonFlags.Let && simpleType(seed.type ?? undefined, "u32") &&
      seed.initializer instanceof IntegerLiteralExpression && candidate.blocks === first.blocks &&
      outputs.has(candidate.pointer) ? candidate : undefined;
    if (stages.length < 2 && !count) continue;
    // On AMD64 V8, short packed stages can pay for the guard and forwarding.
    // Expanded stages (for example scalarized floating-point arithmetic) and
    // long chains consume enough registers to lose the memory-traffic benefit.
    // A two-input saturating stage can use the AMD64 packed stream schedule
    // when its loop stays at function scope. Moving it into a multi-output
    // guard degrades the alias fallback, even when fusion helps disjoint data.
    const competingSaturation = outputs.size > 1 && stages.some(map =>
      map.store.loads.length > 1 && /^(add|sub)_sat</.test(map.store.operator ?? ""));
    if (selectiveX64 && (stages.length < 3 || stages.length > 4 || competingSaturation ||
        stages.some(map => map.store.steps.length > 8) ||
        stages.reduce((cost, map) => cost + map.store.steps.length, 0) > 16)) {
      index += stages.length - 1;
      continue;
    }
    // Float stages on ARM64 Wago can look cheap in the source-level step list
    // while their lowered operations lose the alias case. Keep their original
    // byte-stride loop schedule along with other expanded stages.
    if (selectiveWagoByte && first.byteStride && stages.some(map =>
        map.store.steps.length > 8 || /<f(?:32|64)>$/.test(map.store.operator ?? ""))) {
      index += stages.length - 1;
      continue;
    }
    // Wago's AMD64 lowering benefits from single-output integer maps. Float
    // stages and multi-output feedback lose throughput on aliased buffers.
    if (selectiveWagoX64 && (outputs.size > 1 || stages.some(map =>
        map.store.steps.length > 8 || /<f(?:32|64)>$/.test(map.store.operator ?? "")))) {
      index += stages.length - 1;
      continue;
    }
    // Deep in-place saturation chains lost throughput on ARM64 V8 and JSC.
    // Keep these passes separate unless the deployment explicitly requests fusion.
    if (avoidLongSaturation && stages.length === 4 && outputs.size < stages.length &&
        stages.some(map => map.store.signedSaturation)) {
      index += stages.length - 1;
      continue;
    }
    const tag = `${prefix}Map${definitions.length}`;
    const span = `${tag}Span`, limit = `${tag}Limit`, offset = `${tag}Offset`, i = `${tag}Index`;
    const end = (pointer: string) =>
      `u64(${pointer}) + ${packed && inputs.has(pointer) ? `(${span} << ${first.inputShift - 4})` : span}`;
    const disjoint = (a: string, d: string) => `((${end(a)}) <= u64(${d}) || (${end(d)}) <= u64(${a}))`;
    const destinations = [...outputs];
    const maskedBlend = stages.length === 2 ? stages[1].store.maskedBlend : undefined;
    const tunedExact = tuneExactInputs && !count && destinations.length === 1 &&
      (first.store.operator === "avgr<u8>" && maskedBlend === "luma" ||
        first.store.operator === "add_sat<i16>" && maskedBlend === "pcm");
    const staticExactInputs = exactInputMode === "static" || tunedExact;
    const exactMapInputs = staticExactInputs || exactInputMode === "1";
    const checks = [...new Set([...inputs, ...destinations])].map(pointer => `(${end(pointer)}) <= ${limit}`);
    if (first.byteStride) checks.unshift(`(${first.blocks} & 15) == 0`, `${first.blocks} <= 0xfffffff0`);
    if (count) checks.unshift(`${first.blocks} >= 8`);
    destinations.forEach((dst, i) => {
      for (const previous of destinations.slice(0, i)) checks.push(disjoint(previous, dst));
    });
    const cached = new Map([...inputs].map((src, n) => [src, `${tag}Input${n}`]));
    if (count) forwarded.add(count.pointer);
    const firstWrite = new Map<string, number>();
    const lastInputRead = new Map<string, number>();
    for (const [stage, map] of stages.entries()) {
      for (const src of map.sources.values())
        if (!firstWrite.has(src)) lastInputRead.set(src, stage);
      if (!firstWrite.has(map.dst)) firstWrite.set(map.dst, stage);
    }
    const exact = new Map<string, string>();
    if (exactMapInputs && !packed && destinations.length === 1) {
      for (const [src, loc] of cached)
        if (src !== first.dst && lastInputRead.get(src)! > 0) exact.set(src, `${loc}Aliases`);
      if (staticExactInputs && exact.size > 2) exact.clear();
      if (exact.size) forwarded.add(first.dst);
    }
    const lastWrite = new Map(stages.map(({ dst }, stage) => [dst, stage]));
    const externalLoads = new Map((packed ? [] : [...cached]).map(([src, loc]) => {
      const omit = staticExactInputs && ![...first.sources.values()].includes(src) ? exact.get(src) : undefined;
      const load = (half: string) => `${prefix}.${half}(${src} + ${offset})`;
      return [src, `const ${loc}Lo = ${omit ? `${omit} ? u64(0) : ` : ""}${load("low")};
        const ${loc}Hi = ${omit ? `${omit} ? u64(0) : ` : ""}${load("high")};`];
    }));
    const deferLoads = stages.length > 2 || forwarded.size > 0;
    const loads = deferLoads ? [] : [...externalLoads.values()];
    const produced = new Map([...forwarded].map((dst, n) => [dst, `${tag}Result${n}`]));
    const results = [...produced.values()].map(loc => `let ${loc}Lo: u64 = 0; let ${loc}Hi: u64 = 0;`);
    const calls: string[] = [];
    const literals = new Map<string, Expression>();
    for (const dst of destinations) {
      for (const src of inputs) {
        if (dst === src) continue;
        const separate = disjoint(dst, src);
        // At equal addresses a later read must see the preceding stage's
        // result. The exact path forwards both words of that result.
        checks.push(count && stages.length === 1 ? `(${dst} <= ${src} || ${separate})` :
          exact.has(src) || lastInputRead.get(src)! <= firstWrite.get(dst)!
          ? `(${dst} == ${src} || ${separate})` : separate);
      }
    }
    for (const [stage, map] of stages.entries()) {
      if (deferLoads) {
        for (const src of map.sources.values()) {
          const load = externalLoads.get(src);
          if (load) calls.push(load);
          externalLoads.delete(src);
        }
      }
      const steps = map.store.steps.slice();
      const params = ["p0: usize"], args = [`${map.dst} + ${offset}`];
      let scalarIndex = 0;
      for (const load of map.store.loads) {
        const p = `p${load.argument}`;
        steps[load.step] = `const ${load.word}lo = ${p}Lo; const ${load.word}hi = ${p}Hi; ${prefix}.remember(${load.word}hi);`;
      }
      for (let arg = 1; arg < map.store.types.length; arg++) {
        const p = `p${arg}`, src = map.sources.get(arg);
        if (src === undefined) {
          const scalar = `${tag}Scalar${stage}_${arg}`;
          literals.set(scalar, map.scalars[scalarIndex++]);
          params.push(`${p}: ${map.store.types[arg]}`);
          args.push(scalar);
        } else if (packed) {
          params.push(`${p}: usize`);
          args.push(`${src} + (${offset} << ${first.inputShift - 4})`);
        } else {
          const write = firstWrite.get(src);
          const loc = write !== undefined && write < stage ? produced.get(src)! : cached.get(src)!;
          params.push(`${p}Lo: u64`, `${p}Hi: u64`);
          const alias = stage ? exact.get(src) : undefined;
          const previous = produced.get(first.dst);
          for (const half of ["Lo", "Hi"])
            args.push(alias ? `(${alias} ? ${previous}${half} : ${loc}${half})` : `${loc}${half}`);
        }
      }
      const helper = `${tag}Stage${stage}`;
      const result = produced.get(map.dst);
      // The guard makes these stores private, disjoint and nontrapping.
      // Forward intermediate words but write only each destination's final version.
      const work = `${steps.join("\n")} ${lastWrite.get(map.dst) === stage ? map.store.store : ""}`;
      if (result) {
        // Keep both result words in locals. The public scratch word can
        // reflect the last intermediate of an expanded vector helper.
        const address = `${helper}Address`;
        const bindings = params.map((param, i) => `const ${param} = ${i === 0 ? address : args[i]};`);
        calls.push(`const ${address} = ${args[0]};
        {
          ${bindings.join("\n")}
          ${work}
          ${result}Lo = ${map.store.result}lo; ${result}Hi = ${map.store.result}hi;
        }`);
      } else {
        definitions.push(`@inline function ${helper}(${params.join(", ")}): void { ${work} }`);
        calls.push(`${helper}(${args.join(", ")});`);
      }
    }
    let countScratch = "", publish = "";
    let meterBatch = false;
    let clearBatch = "", flushBatch = "";
    if (count) {
      const output = produced.get(count.pointer)!;
      const masked = (word: string) => count.mask ? `${word} & u64(${count.mask})` : word;
      const last = `${tag}CountHi`, lo = `${tag}PopcountLo`, hi = `${tag}PopcountHi`;
      const lanes = count.lanes;
      const meter = process.env["AS_SIMD_WORD_PACKED_METER"];
      countScratch = `let ${lo}: u32 = 0; let ${hi}: u32 = 0;`;
      const popcount = (word: string) => lanes
        ? `${prefix}.countUniformWord<u${lanes.width}, ${lanes.equal ? "bool" : "i32"}, ${lanes.absolute ? "bool" : "i32"}>(${word}, u64(${lanes.bound}))`
        : `u32(popcnt<u64>(${masked(word)}))`;
      if (lanes && meter !== "popcnt") {
        meterBatch = meter !== "pair";
        const type = "u" + lanes.width;
        const pair = `${prefix}.meterPair<${type}, ${lanes.equal ? "bool" : "i32"}, ${lanes.absolute ? "bool" : "i32"}>(${output}Lo, ${output}Hi, u64(${lanes.bound}))`;
        countScratch = `let ${lo}: u32 = 0;`;
        if (meterBatch) {
          const bins = `${tag}Bins`;
          clearBatch = `let ${bins}: u64 = 0;`;
          calls.push(`${bins} += ${pair};`);
          flushBatch = `${lo} += ${prefix}.sumMeter<${type}, bool>(${bins});`;
        } else calls.push(`${lo} += ${prefix}.sumMeter<${type}, i32>(${pair});`);
        publish = `${count.total} += ${lo};`;
      } else {
        calls.push(`${lo} += ${popcount(`${output}Lo`)}; ${hi} += ${popcount(`${output}Hi`)};`);
        publish = `${count.total} += ${lo} + ${hi};`;
      }
      if (!lanes) {
        countScratch += ` let ${last}: u64 = 0;`;
        calls.push(`${last} = ${masked(`${output}Hi`)};`);
        publish += `${prefix}.remember(${last});`;
      }
    }
    const iteration = `
      const ${offset} = ${first.byteStride ? `usize(${i})` : `usize(${i}) << 4`};
      ${loads.join("\n")}
      ${results.join("\n")}
      ${calls.join("\n")}
    `;
    const loop = meterBatch ? `
      let ${i}: u32 = 0;
      while (${i} < ${first.blocks}) {
        const ${tag}Stop = ${first.blocks} - ${i} < 64 ? ${first.blocks} : ${i} + 64;
        ${clearBatch}
        for (; ${i} < ${tag}Stop; ${i}++) { ${iteration} }
        ${flushBatch}
      }
    ` : `for (let ${i}: ${first.byteStride ? "usize" : "u32"} = 0; ${i} < ${first.blocks};
      ${first.byteStride ? `${i} += 16` : `${i}++`}) { ${iteration} }`;
    const runLoop = (flags: string) => `${flags}\n${countScratch}\n${loop}\n${publish}`;
    const aliases = [...exact];
    const select = (index: number, flags: string): string => {
      if (index === aliases.length) return runLoop(flags);
      const [src, flag] = aliases[index];
      return `if (${src} == ${first.dst}) {
        ${select(index + 1, flags + `const ${flag} = true;\n`)}
      } else {
        ${select(index + 1, flags + `const ${flag} = false;\n`)}
      }`;
    };
    const wrapper = parse(`{
      const ${span} = ${first.byteStride ? `u64(${first.blocks})` : `u64(${first.blocks}) << 4`};
      const ${limit} = u64(memory.size()) << 16;
      if (${checks.join(" && ")}) {
        ${staticExactInputs ? select(0, "") :
          runLoop(aliases.map(([src, flag]) => `const ${flag} = ${src} == ${first.dst};`).join("\n"))}
      }
    }`) as BlockStatement;
    const branch = wrapper.statements[2] as IfStatement;
    walk(branch.ifTrue, node => {
      if (node instanceof CallExpression) {
        node.args = node.args.map(arg => literals.get(name(arg) ?? "") ?? arg);
      } else if (node instanceof VariableDeclaration) {
        const literal = literals.get(name(node.initializer) ?? "");
        if (literal) node.initializer = literal;
      }
    });
    const original = body.slice(index, following);
    if (count) original.push(body[following + 1]);
    branch.ifFalse = Node.createBlockStatement(original, body[index].range);
    if (count) {
      body.splice(index, stages.length + 2, body[following], wrapper);
      fusedCount = true;
    } else body.splice(index, stages.length, wrapper);
  }
  return fusedCount;
}
