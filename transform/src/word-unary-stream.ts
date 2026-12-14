import {
  BlockStatement, CallExpression, Expression, FloatLiteralExpression, FunctionDeclaration, IfStatement,
  IntegerLiteralExpression, Statement, Token, UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import { wordStreamLoops, wordStreamName, wordStreamSetup, type WordStreamSetup } from "./word-stream-loop.js";

function integer(expr: Expression): number | undefined {
  if (expr instanceof IntegerLiteralExpression) return i64_to_f64(expr.value);
  if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus &&
      expr.operand instanceof IntegerLiteralExpression) return -i64_to_f64(expr.operand.value);
  return undefined;
}

function uniformBound(expr: Expression, bits: string, operation: (call: CallExpression) => string | undefined) {
  if (!(expr instanceof CallExpression) || expr.args.length !== 1 ||
      ![`splat<i${bits}>`, `splat<u${bits}>`].includes(operation(expr) ?? "")) return;
  const value = integer(expr.args[0]);
  if (value === undefined || !Number.isSafeInteger(value)) return;
  const width = BigInt(bits);
  return `u64(0x${(BigInt.asUintN(Number(bits), BigInt(value)) *
    (0xffffffffffffffffn / ((1n << width) - 1n))).toString(16)})`;
}

function unaryMap(expr: CallExpression, prefix: string, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined) {
  function load(value: Expression) {
    return value instanceof CallExpression && vector(value) === "load" && !value.typeArguments?.length &&
      value.args.length === 1 ? wordStreamName(value.args[0]) : undefined;
  }
  const name = lane(expr) ?? "";
  const abs = /^abs<(i(?:8|16|32))>$/.exec(name);
  if (abs && expr.args.length === 1) {
    const src = load(expr.args[0]);
    if (src) return { src, apply: (word: string) => `${prefix}.absoluteWord<${abs[1]}>(${word})` };
  }
  const binary = /^(add_sat|sub_sat|lt|le|gt|ge)<([iu])(8|16|32)>$/.exec(name);
  if (!binary || expr.args.length !== 2) return;
  const [, op, sign, bits] = binary;
  const left = load(expr.args[0]);
  const src = left ?? load(expr.args[1]);
  const bound = uniformBound(expr.args[left ? 1 : 0], bits, lane);
  if (!src || !bound) return;
  const type = sign + bits;
  const yes = (value: boolean) => value ? "bool" : "i32";
  if (op === "add_sat" || op === "sub_sat") {
    if (sign !== "u" || bits === "32" || op === "sub_sat" && !left) return;
    return { src, apply: (word: string) => `${prefix}.uniformSaturationWord<${type}, ${yes(op === "sub_sat")}>(${word}, ${bound})` };
  }
  const reverse = (op === "lt" || op === "ge") === !!left;
  const invert = op === "ge" || op === "le";
  return { src, apply: (word: string) =>
    `${prefix}.greaterThanUniformWord<${type}, ${yes(reverse)}, ${yes(invert)}>(${word}, ${bound})` };
}

const floatOperators = { add: "+", sub: "-", mul: "*", div: "/" } as const;
const floatBinary = /^(add|sub|mul|div)<(f32|f64)>$/;

function floatMap(expr: CallExpression, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined) {
  const outer = floatBinary.exec(lane(expr) ?? "");
  if (!outer) return;
  const [, , type] = outer;
  function constant(value: Expression): string | undefined {
    if (!(value instanceof CallExpression) || lane(value) !== `splat<${type}>` || value.args.length !== 1) return;
    const literal = value.args[0];
    const negative = literal instanceof UnaryPrefixExpression && literal.operator === Token.Minus;
    const magnitude = negative ? literal.operand : literal;
    if (!(magnitude instanceof FloatLiteralExpression) && !(magnitude instanceof IntegerLiteralExpression)) return;
    const valueNumber = magnitude instanceof FloatLiteralExpression ? magnitude.value : i64_to_f64(magnitude.value);
    if (!Number.isFinite(valueNumber) || magnitude instanceof IntegerLiteralExpression &&
        (!Number.isSafeInteger(valueNumber) || valueNumber > 0x7fffffff)) return;
    const number = negative ? -valueNumber : valueNumber;
    return `${type}(${Object.is(number, -0) ? "-0.0" : number})`;
  }
  function chain(value: Expression, depth: number): { src: string; apply: (word: string) => string } | undefined {
    if (!(value instanceof CallExpression) || depth > 3) return;
    if (vector(value) === "load" && !value.typeArguments?.length && value.args.length === 1) {
      const src = wordStreamName(value.args[0]);
      return src ? { src, apply: word => word } : undefined;
    }
    const op = floatBinary.exec(lane(value) ?? "");
    if (op?.[2] !== type || value.args.length !== 2) return;
    const left = constant(value.args[0]);
    const right = left === undefined ? constant(value.args[1]) : undefined;
    if (left === undefined && right === undefined) return;
    const input = chain(value.args[left === undefined ? 0 : 1], depth + 1);
    if (!input) return;
    const symbol = floatOperators[op[1] as keyof typeof floatOperators];
    return { src: input.src, apply: word => `(${left ?? input.apply(word)} ${symbol} ${right ?? input.apply(word)})` };
  }
  const result = chain(expr, 0);
  return result && { ...result, type };
}

/** Guard whole spans once, then run independent unary maps on machine words. */
export function streamWordUnary(fn: FunctionDeclaration, prefix: string, wordWidth: number, floatWidth: number,
  pairFloatMemory: boolean,
  vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined,
  definitions: string[], statement: (text: string) => Statement): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const stream of wordStreamLoops(fn, 2)) {
    const expr = stream.call.args[1];
    if (vector(stream.call) !== "store" || stream.call.typeArguments?.length || !(expr instanceof CallExpression)) continue;
    const float = floatWidth ? floatMap(expr, vector, lane) : undefined;
    const map = float ?? (wordWidth ? unaryMap(expr, prefix, vector, lane) : undefined);
    if (!map || map.src === stream.dst || !stream.cursors.includes(map.src)) continue;
    const apply = map.apply;
    const width = float ? floatWidth : wordWidth;
    const type = float?.type ?? "u64";
    const stride = type === "f32" ? 4 : 8;
    const name = `${prefix}${float ? "Float" : "Unary"}Stream${definitions.length}`;
    function emit(src: string, dst: string, bytes: number, backwards: boolean): string {
      const computes: string[] = [];
      const stores: string[] = [];
      const packed = pairFloatMemory && type === "f32";
      for (let offset = 0; offset < bytes; offset += packed ? 8 : stride) {
        const lane = `${name}Lane${offset}`;
        if (packed) {
          const raw = `${lane}Word`;
          computes.push(`const ${raw} = load<u64>(${src}, ${offset});`);
          const lo = apply(`${prefix}.float32(${raw}, 0)`);
          const hi = apply(`${prefix}.float32(${raw}, 32)`);
          computes.push(`const ${lane} = ${prefix}.packFloat32(${lo}, ${hi});`);
          stores.push(`store<u64>(${dst}, ${lane}, ${offset});`);
        } else {
          computes.push(`const ${lane} = ${apply(`load<${type}>(${src}, ${offset})`)};`);
          stores.push(`store<${type}>(${dst}, ${lane}, ${offset});`);
        }
      }
      return [...computes, ...(backwards ? stores.reverse() : stores)].join("\n");
    }
    definitions.push(`
      function ${name}(dst: usize, src: usize, blocks: u32): u32 {
        if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 16 || blocks >= 0x10000000) return 0;
        const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
        const srcEnd = u64(src) + span;
        if (srcEnd > limit || u64(dst) + span > limit || (dst > src && u64(dst) < srcEnd)) return 0;
        const done = blocks & ${~(width - 1)};
        const stop = dst + (usize(done) << 4);
        while (dst != stop) {
          ${emit("src", "dst", width * 16, false)}
          src += ${16 * width};
          dst += ${16 * width};
        }
        return done;
      }
    `);
    if (!float) {
      result.push(wordStreamSetup(stream, [map.src], name, statement));
      continue;
    }
    const replacement = wordStreamSetup(stream, [map.src], name, setup => statement(`{
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4) {} else {
        ${setup}
        while (${stream.blocks}--) {
          ${emit(map.src, stream.dst, 16, true)}
          ${map.src} += 16;
          ${stream.dst} += 16;
        }
      }
    }`));
    // The tail captures all inputs before storing. Store the final lane
    // first so an out-of-bounds vector store leaves the entire vector intact.
    ((replacement.setup as BlockStatement).statements[0] as IfStatement).ifTrue = stream.loop;
    replacement.replace = true;
    result.push(replacement);
  }
  return result;
}
