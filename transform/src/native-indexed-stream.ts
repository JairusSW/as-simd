import {
  BlockStatement, CallExpression, DeclarationStatement, Expression, FloatLiteralExpression, ForStatement,
  FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement, IntegerLiteralExpression, Node, ParameterNode,
  ParenthesizedExpression, PropertyAccessExpression, Source, Statement, Token, UnaryPrefixExpression, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";
import { indexedWordLocals, wordIndexedSpan, wordIndexedStreams } from "./word-stream-loop.js";

const lanes = new Set(["i8x16", "i16x8", "i32x4", "i64x2", "f32x4", "f64x2"]);
const reserved = new Set(["v128", "i32", "u32", "usize", ...lanes]);
const bitwise = new Set(["and", "andnot", "or", "xor", "not", "bitselect"]);
const arithmetic = /^(?:abs|neg|splat|add|sub|mul|div|avgr_u|(?:add|sub)_sat_[su]|(?:lt|le|gt|ge)(?:_[su])?|eq|ne)$/;
const extrema = /^(?:min|max)_[su]$/;
export type NativeIndexedProfile = "all" | "v8" | "jsc" | "wago" | "saturation" | "arm64-wago" | "x64-wago" | "x64-pointwise";
type IndexedLoad = { base: string; offset: number };

function intrinsic(call: CallExpression): [string, string] | undefined {
  const target = call.expression;
  if (call.typeArguments?.length || !(target instanceof PropertyAccessExpression) ||
      !(target.expression instanceof IdentifierExpression)) return;
  return [target.expression.text, target.property.text];
}

function contiguousTaps(root: string, reads: readonly IndexedLoad[]): number {
  const lane = /^i(8|16|32)x\d+\.(?:min|max)_[su]$/.exec(root);
  if (!lane) return 0;
  const bytes = Number(lane[1]) >> 3;
  const rows = new Map<string, number[]>();
  for (const { base, offset } of reads) {
    const offsets = rows.get(base);
    if (offsets) offsets.push(offset);
    else rows.set(base, [offset]);
  }
  const taps = reads.length / rows.size;
  return rows.size <= 3 && taps >= 3 && taps <= 9 && [...rows.values()].every(offsets =>
    offsets.length === taps && offsets.sort((a, b) => a - b).every((offset, i) => offset === i * bytes)) ? taps : 0;
}

function indexedBodies(fn: FunctionDeclaration, root: BlockStatement): BlockStatement[] {
  const blocks = [root];
  const parameters = new Set(fn.signature.parameters.map(parameter => parameter.name.text));
  const nestedFunctions = new WeakSet<Node>();
  let shadowed = false;
  walk(root, (node, parent) => {
    const insideNestedFunction = parent !== null && nestedFunctions.has(parent);
    if (!insideNestedFunction && node instanceof DeclarationStatement && parameters.has(node.name.text)) shadowed = true;
    if (insideNestedFunction || node instanceof FunctionDeclaration) {
      nestedFunctions.add(node);
      return;
    }
    if (node instanceof BlockStatement && node !== root &&
        node.statements.some(statement => statement instanceof ForStatement)) blocks.push(node);
  });
  // The stream matcher binds addresses and bounds to function parameters.
  // Leave nested scopes alone when a local can hide one of those names.
  return shadowed ? [root] : blocks;
}

/** Expose indexed vector maps to the native backend's existing cursor schedulers. */
export function lowerNativeIndexedStreams(source: Source, profile: NativeIndexedProfile,
  statement: (text: string) => Statement): void {
  if (!source.text.includes("v128") || !source.text.includes("for")) return;
  const names = new Set<string>();
  let shadowed = false;
  for (const stmt of source.statements) walk(stmt, node => {
    if (node instanceof IdentifierExpression) names.add(node.text);
    if ((node instanceof DeclarationStatement || node instanceof ParameterNode) && reserved.has(node.name.text) ||
        node instanceof ImportStatement && (reserved.has(node.namespaceName?.text ?? "") ||
          node.declarations?.some(decl => reserved.has(decl.name.text)))) shadowed = true;
  });
  if (shadowed) return;
  let prefix = "__as_simd_indexed";
  while (names.has(`${prefix}Remaining`) || [0, 1, 2, 3].some(i => names.has(`${prefix}Ptr${i}`))) prefix += "_";
  const wagoSaturation = profile === "arm64-wago" || profile === "x64-wago";
  const saturationOnly = profile === "saturation";
  const x64Pointwise = profile === "x64-pointwise" || profile === "x64-wago";
  const byteStrideMode = process.env["AS_SIMD_NATIVE_BYTE_STRIDE"];
  const allowByteStride = byteStrideMode === "1" ||
    byteStrideMode === undefined && (profile === "wago" || profile === "saturation" || wagoSaturation);

  for (const fn of source.statements) {
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement)) continue;
    if (fn.typeParameters?.some(parameter => reserved.has(parameter.name.text))) continue;
    const streams = indexedBodies(fn, fn.body).flatMap(block =>
      wordIndexedStreams(fn, true, true, allowByteStride, profile === "saturation" || wagoSaturation, block));
    for (const stream of streams) {
      const { parent, loop, call, dst, blocks, pointer, locals } = stream;
      const op = intrinsic(call);
      if (op?.[0] !== "v128" || op[1] !== "store") continue;
      const loads = new Map<CallExpression, IndexedLoad>();
      const declared = new Map<string, Expression>();
      let budget = 56;
      let operations = 0;
      let divides = false;
      function closed(expr: Expression): boolean {
        if (--budget < 0) return false;
        if (expr instanceof ParenthesizedExpression) return closed(expr.expression);
        if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus) return closed(expr.operand);
        if (expr instanceof IntegerLiteralExpression || expr instanceof FloatLiteralExpression) return true;
        if (expr instanceof IdentifierExpression) return declared.has(expr.text);
        if (!(expr instanceof CallExpression)) return false;
        const target = intrinsic(expr);
        if (!target) return false;
        const [ns, method] = target;
        if (ns === "v128" && method === "load" && expr.args.length <= 2 && expr.args.length >= 1) {
          const from = pointer(expr.args[0]);
          if (!from) return false;
          const immediate = expr.args[1];
          const offset = immediate instanceof IntegerLiteralExpression ? i64_to_f64(immediate.value) : immediate ? -1 : 0;
          if (offset < 0 || offset > 32) return false;
          loads.set(expr, { base: from, offset });
          return true;
        }
        if (method !== "splat") operations++;
        divides ||= method === "div";
        return (ns === "v128" ? bitwise.has(method) : lanes.has(ns) &&
          (arithmetic.test(method) || extrema.test(method))) && expr.args.every(closed);
      }
      for (const { name, initializer } of locals) {
        if (!closed(initializer)) break;
        declared.set(name, initializer);
      }
      if (declared.size !== locals.length || !closed(call.args[1]) || !loads.size) continue;
      const reads = [...loads.values()];
      let value = call.args[1];
      while (value instanceof ParenthesizedExpression || value instanceof IdentifierExpression)
        value = value instanceof ParenthesizedExpression ? value.expression : declared.get(value.text)!;
      const root = value instanceof CallExpression ? intrinsic(value)?.join(".") : undefined;
      const signedSaturation = /^(?:i8x16|i16x8)\.(?:add|sub)_sat_s$/.test(root ?? "") &&
        reads.length === 2 && reads[0].base !== reads[1].base && reads.every(({ offset }) => offset === 0);
      // Dispatch only the measured shape. Every temporary must participate
      // in the result, and both operands must resolve directly to loads.
      const resolve = wagoSaturation && signedSaturation &&
        !(profile === "arm64-wago" && root === "i16x8.add_sat_s") && indexedWordLocals(stream);
      const tunedSaturation = resolve && value instanceof CallExpression && value.args.length === 2 &&
        value.args.every(arg => {
          const operand = resolve(arg);
          return operand instanceof CallExpression && loads.has(operand);
        });
      if (saturationOnly && !signedSaturation) continue;
      // The AMD64 unroller benefits most when address calculation is
      // comparable to the arithmetic. Only group a small, single-use
      // expression over distinct streams with no neighboring reads.
      const pointwise = x64Pointwise && !stream.byteStride && !divides && reads.length <= 3 &&
        operations > 0 && operations <= Math.max(1, reads.length - 1) &&
        reads.every(({ offset }) => offset === 0) && new Set(reads.map(({ base }) => base)).size === reads.length &&
        (reads.length < 3 || reads.some(({ base }) => base === dst)) && indexedWordLocals(stream);
      if (x64Pointwise && !pointwise && !tunedSaturation) continue;
      if (!tunedSaturation && wagoSaturation && stream.type === "i32" &&
          stream.first === undefined && !stream.byteStride) continue;
      if (reads.some(({ offset }) => offset !== 0)) {
        const window = process.env["AS_SIMD_NATIVE_INDEXED_WINDOWS"];
        const taps = contiguousTaps(root ?? "", reads);
        const tuned = reads.length === taps && (taps === 5 || taps === 7) &&
          /^i(?:8|16)x/.test(root ?? "") && process.env["AS_SIMD_NATIVE_WINDOWS"] !== "0";
        if (!taps || !(window === "1" || (window === undefined && (profile === "all" || tuned)))) continue;
      } else if (loads.size > 3 || budget < 32) continue;
      else if (profile !== "all" && !saturationOnly && !tunedSaturation && !pointwise) {
        const unary = loads.size === 1 && (root === "i16x8.abs" || root === "i8x16.add_sat_u" ||
          root === "i8x16.gt_u" || root === "f32x4.mul" || (root === "f32x4.add" && profile !== "jsc"));
        const binary = loads.size === 2 && (root === "v128.andnot" || root === "i16x8.add_sat_s" ||
          root === "i16x8.sub" || root === "i8x16.avgr_u");
        const parity = loads.size === 3 && root === "v128.xor" && reads.some(({ base }) => base === dst);
        if (!unary && !(profile !== "v8" && (binary || parity))) continue;
      }

      // The ordered loop visits identical addresses even when a cursor wraps.
      // The native scheduler still performs its usual bounds and alias checks.
      const bases = new Set([dst, ...reads.map(({ base }) => base)]);
      const cursors = new Map([...bases].map((base, i) => [base, `${prefix}Ptr${i}`]));
      const count = `${prefix}Remaining`;
      const { count: remaining, displacement, wrapLimit } = wordIndexedSpan(stream);
      const setup = statement(`{
        let ${count} = ${remaining};
        ${[...cursors].map(([base, cursor]) => `let ${cursor} = ${base}${displacement};`).join("\n")}
        while (${count}--) {
          ${[...cursors.values()].map(cursor => `${cursor} += 16;`).join("\n")}
        }
      }`) as BlockStatement;
      const body = (setup.statements.at(-1) as WhileStatement).body as BlockStatement;
      function withCursors(expr: Expression): Expression {
        if (expr instanceof ParenthesizedExpression)
          return Node.createParenthesizedExpression(withCursors(expr.expression), expr.range);
        if (expr instanceof UnaryPrefixExpression)
          return Node.createUnaryPrefixExpression(expr.operator, withCursors(expr.operand), expr.range);
        if (!(expr instanceof CallExpression)) return expr;
        const base = expr === call ? dst : loads.get(expr)?.base;
        const args = expr.args.map((arg, i) =>
          i === 0 && base !== undefined ? Node.createIdentifierExpression(cursors.get(base)!, arg.range) : withCursors(arg));
        return Node.createCallExpression(expr.expression, expr.typeArguments, args, expr.range);
      }
      body.statements.unshift(...locals.map(({ initializer, statement: original }) => {
        const [decl] = original.declarations;
        return Node.createVariableStatement(original.decorators, [
          Node.createVariableDeclaration(decl.name, decl.decorators, decl.flags, decl.type,
            withCursors(initializer), decl.range),
        ], original.range);
      }), Node.createExpressionStatement(withCursors(call)));

      let replacement: Statement = setup;
      if (wrapLimit) {
        // The induction variable can wrap and continue iterating.
        const guard = statement(`if (${blocks} <= ${wrapLimit}) {} else {}`) as IfStatement;
        guard.ifTrue = setup;
        guard.ifFalse = loop;
        replacement = guard;
      }
      parent.statements[parent.statements.indexOf(loop)] = replacement;
    }
  }
}
