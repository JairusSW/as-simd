import {
  BlockStatement, CallExpression, Expression, FunctionDeclaration, IdentifierExpression, IfStatement,
  IntegerLiteralExpression, Node, PropertyAccessExpression, Statement, Token, UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import { byteMaskOperations, identityBytes, maskBytes, type MappedByte, zeroByte } from "./byte-map-chain.js";
import { genericLaneType } from "./source-tree.js";
import { emitByteMapWord, shuffleLaneBytes } from "./word-byte-routing.js";
import { indexedWordLocals, wordIndexedSpan, wordIndexedStreams } from "./word-stream-loop.js";

type IndexedStream = ReturnType<typeof wordIndexedStreams>[number];
const invertBytes = identityBytes.map(() => 255);

function literal(expr: Expression): number | undefined {
  if (expr instanceof IntegerLiteralExpression) {
    const value = i64_to_f64(expr.value);
    if (Number.isSafeInteger(value)) return value;
  }
  if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus &&
      expr.operand instanceof IntegerLiteralExpression) {
    const value = literal(expr.operand);
    if (value !== undefined) return -value;
  }
  return undefined;
}

function vectorBytes(expr: Expression, injected: readonly string[]): number[] | undefined {
  if (!(expr instanceof CallExpression)) return;
  const callee = expr.expression;
  if (callee instanceof IdentifierExpression && callee.text === "i8x16" && injected.includes("i8x16") &&
      !expr.typeArguments?.length &&
      expr.args.length === 16) {
    const bytes = expr.args.map(literal);
    if (bytes.every(byte => byte !== undefined)) return bytes.map(byte => byte & 255);
  }
  if (!(callee instanceof PropertyAccessExpression) || !(callee.expression instanceof IdentifierExpression) ||
      callee.property.text !== "splat" || expr.args.length !== 1) return;
  const lane = callee.expression.text;
  if (!injected.includes(lane)) return;
  const type = lane === "v128" ? genericLaneType(expr) : undefined;
  const generic = type && /^[iu](8|16|32)$/.test(type) ? Number(type.slice(1)) / 8 : 0;
  const width = lane === "v128" ? generic : expr.typeArguments?.length ? 0 :
    lane === "i8x16" ? 1 : lane === "i16x8" ? 2 : lane === "i32x4" ? 4 : 0;
  const value = literal(expr.args[0]);
  if (!width || value === undefined) return;
  return Array.from({ length: 16 }, (_, i) => (value >>> ((i % width) * 8)) & 255);
}

function readMap(stream: IndexedStream, injected: readonly string[],
  operation: (expr: Expression) => string | undefined):
  { source: string; bytes: readonly MappedByte[]; routesBytes: boolean } | undefined {
  // Only the recognized loads and literal vector operations below can
  // survive resolution, so a reused temporary has no additional effects.
  const resolveLocals = indexedWordLocals(stream, true);
  if (!resolveLocals) return;
  const resolve = resolveLocals;
  let source: string | undefined;
  let routesBytes = false;
  let budget = 32;

  function read(expr: Expression): readonly MappedByte[] | undefined {
    if (--budget < 0) return;
    const value = resolve(expr);
    if (!(value instanceof CallExpression)) return;
    const { args, expression } = value;
    const method = operation(value);
    if (method === "load" && args.length === 1) {
      const pointer = stream.pointer(args[0]);
      if (!pointer || (source && pointer !== source)) return;
      source = pointer;
      return identityBytes;
    }
    if (method === "not" && args.length === 1) {
      const input = read(args[0]);
      if (input) return maskBytes(input, invertBytes, "xor");
      return;
    }

    const byteSwizzle = !value.typeArguments?.length && expression instanceof PropertyAccessExpression &&
      expression.expression instanceof IdentifierExpression && expression.expression.text === "i8x16" &&
      injected.includes("i8x16") && expression.property.text === "swizzle";
    if ((byteSwizzle || method === "swizzle") && args.length === 2) {
      const indices = vectorBytes(resolve(args[1]), injected);
      const input = indices && read(args[0]);
      if (!input || !indices) return;
      routesBytes = true;
      return indices.map(index => input[index] ?? zeroByte);
    }

    const laneBytes = shuffleLaneBytes(value, injected);
    if (laneBytes && args.length === 2 + 16 / laneBytes) {
      const indices = args.slice(2).map(literal);
      if (!indices.every((index): index is number =>
        index !== undefined && index >= 0 && index < 32 / laneBytes)) return;
      const operand = (arg: Expression) =>
        vectorBytes(resolve(arg), injected)?.map(flip => ({ ...zeroByte, flip })) ?? read(arg);
      const left = operand(args[0]), right = operand(args[1]);
      if (!left || !right) return;
      routesBytes = true;
      const bytes = [...left, ...right];
      return indices.flatMap(index => bytes.slice(index * laneBytes, (index + 1) * laneBytes));
    }

    const mask = byteMaskOperations.find(op => op === method);
    if (!mask || args.length !== 2) return;
    const right = vectorBytes(resolve(args[1]), injected);
    const constant = right ?? (mask !== "andnot" ? vectorBytes(resolve(args[0]), injected) : undefined);
    const input = constant && read(right ? args[0] : args[1]);
    if (constant && input) return maskBytes(input, constant, mask);
    return;
  }

  const bytes = read(stream.call.args[1]);
  if (source && bytes) return { source, bytes, routesBytes };
  return;
}

function mapBlock(bytes: readonly MappedByte[], i: number, source: string, offset: string, prefix: string,
  foldReplication: boolean, ordered = false): string {
  const words = [`lo${i}`, `hi${i}`];
  const low = `store<u64>(dst + ${offset}, ${emitByteMapWord(bytes, 0, words, prefix, foldReplication)});`;
  const high = `store<u64>(dst + ${offset}, ${emitByteMapWord(bytes, 8, words, prefix, foldReplication)}, 8);`;
  return `const ${words[0]} = load<u64>(${source} + ${offset});
    const ${words[1]} = load<u64>(${source} + ${offset}, 8);
    ${ordered ? high + low : low + high}`;
}

function packedLoop(name: string, bytes: readonly MappedByte[], stages: readonly (readonly MappedByte[])[],
  prefix: string, width: number, foldReplication: boolean, cursorType?: IndexedStream["type"]): string[] {
  const batch = (count: number) => Array.from({ length: count }, (_, i) => {
    const pos = i === 0 ? "pos" : `(pos + ${i * 16})`;
    return mapBlock(bytes, i, "src", pos, prefix, foldReplication);
  }).join("\n");
  // For unproven spans, keep the original pass order. A high-word
  // store traps before either word is written if the vector won't fit.
  const orderedPasses = (loop: string, offset: string) => stages.map((stage, i) => `
    for (${loop}) {
      const pos = ${offset};
      ${mapBlock(stage, 0, i ? "dst" : "src", "pos", prefix, foldReplication, true)}
    }`).join("\n");
  // Very large byte bounds can cause the source's cursor to wrap. Use
  // its original induction and order so a trapping vector leaves all
  // preceding stores visible without allocating temporary vectors.
  const wrapping = cursorType ? `
    function ${name}Wrap(dst: usize, src: usize, first: ${cursorType}, end: ${cursorType}): bool {
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4) return false;
      ${orderedPasses(`let i: ${cursorType} = first; i < end; i += 16`, "usize(i)")}
      return true;
    }` : "";
  const grouped = `function ${name}(dst: usize, src: usize, blocks: u32): bool {
    if (ASC_FEATURE_THREADS || sizeof<usize>() != 4) return false;
    const span = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    if (blocks >= 0x10000000 || u64(src) + span > limit || u64(dst) + span > limit ||
        (dst > src && u64(dst) < u64(src) + span)) {
      ${orderedPasses("let i: u32 = 0; i < blocks; i++", "usize(i) << 4")}
      return true;
    }
    const end = usize(span);
    let pos: usize = 0;
    for (const stop = end & ~usize(${width * 16 - 1}); pos < stop; pos += ${width * 16}) {
      ${batch(width)}
    }
    for (; pos < end; pos += 16) {
      ${batch(1)}
    }
    return true;
  }`;
  return wrapping ? [grouped, wrapping] : [grouped];
}

/** Forward a sequence of literal byte maps as two packed words. */
export function fuseWordByteMaps(fn: FunctionDeclaration, prefix: string, width: number, foldReplication: boolean,
  injected: readonly string[], operation: (expr: Expression) => string | undefined,
  definitions: string[], parse: (text: string) => Statement): void {
  if (!(fn.body instanceof BlockStatement)) return;
  const streams = new Map<Statement, IndexedStream>();
  for (const stream of wordIndexedStreams(fn, true, true, true)) {
    if (operation(stream.call) === "store") streams.set(stream.loop, stream);
  }
  const statements = fn.body.statements;
  for (let start = 0; start + 1 < statements.length; start++) {
    const first = streams.get(statements[start]);
    const initial = first && readMap(first, injected, operation);
    if (!first || !initial) continue;
    let bytes = initial.bytes, routesBytes = initial.routesBytes;
    const stages = [bytes];
    let end = start + 1;
    for (; end < statements.length; end++) {
      const stream = streams.get(statements[end]);
      if (!stream || stream.dst !== first.dst || stream.blocks !== first.blocks ||
          stream.type !== first.type || stream.first !== first.first || stream.byteStride !== first.byteStride) break;
      const map = readMap(stream, injected, operation);
      if (!map || map.source !== first.dst) break;
      const previous = bytes;
      bytes = map.bytes.map(({ source, keep, flip }) => {
        const input = previous[source];
        return { source: input.source, keep: input.keep & keep, flip: (input.flip & keep) ^ flip };
      });
      stages.push(map.bytes);
      routesBytes ||= map.routesBytes;
    }
    if (end === start + 1 || !routesBytes) continue;

    const name = `${prefix}ByteMap${definitions.length}`;
    const { count, displacement, wrapLimit } = wordIndexedSpan(first);
    definitions.push(...packedLoop(name, bytes, stages, prefix, width, foldReplication, wrapLimit ? first.type : undefined));
    const blocks = first.type === "usize" ? `u32(${count})` : count;
    const args = [first.dst + displacement, initial.source + displacement, blocks].join(", ");
    const call = `${name}(${args})`;
    const setup = wrapLimit
      ? `(${first.blocks} > ${wrapLimit} ? ${name}Wrap(${first.dst}, ${initial.source}, ${first.first ?? "0"}, ${first.blocks}) : ${call})`
      : call;
    const branch = parse(`if (!${setup}) {}`) as IfStatement;
    branch.ifTrue = Node.createBlockStatement(statements.slice(start, end), statements[start].range);
    statements.splice(start, end - start, branch);
  }
}
