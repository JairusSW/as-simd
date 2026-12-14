import {
  CallExpression, Expression, IdentifierExpression, IntegerLiteralExpression,
} from "assemblyscript/dist/assemblyscript.js";
import { halfwordCoefficients } from "./word-halfword-dot.js";

const literal = (value: bigint) => "0x" + value.toString(16);

type Product = { factor: number; parts: { shift: number; mask: bigint }[] };
type Half = { xor: bigint; bias: bigint; belowSignBit: boolean; products: Product[] };

export function pairedByteDotInputs(
  args: readonly Expression[], method: (expr: CallExpression) => string | undefined,
  saved: (ref: IdentifierExpression) => Expression | undefined,
): [IdentifierExpression, IdentifierExpression] | undefined {
  function half(expr: Expression, part: "low" | "high"): [IdentifierExpression, IdentifierExpression] | undefined {
    if (!(expr instanceof CallExpression) || method(expr) !== "dot<i16>" || expr.args.length !== 2) return;
    const inputs = expr.args.map(arg => {
      const extend = arg instanceof IdentifierExpression ? saved(arg) : arg;
      if (!(extend instanceof CallExpression) || method(extend) !== `extend_${part}<u8>` || extend.args.length !== 1) return;
      const [input] = extend.args;
      return input instanceof IdentifierExpression && saved(input) ? input : undefined;
    });
    const [a, b] = inputs;
    return a && b ? [a, b] : undefined;
  }
  const low = half(args[0], "low");
  const left = low ?? half(args[0], "high");
  const right = left && half(args[1], low ? "high" : "low");
  if (!left || !right) return;
  const [a, b] = left, [c, d] = right;
  if ((a.text === c.text && b.text === d.text) || (a.text === d.text && b.text === c.text)) return left;
  return undefined;
}

export function constantByteDot(
  expr: Expression, lanes: 2 | 4, splat: boolean, byteConstructor: boolean,
): [Half, Half] | undefined {
  if (!(expr instanceof CallExpression) || expr.typeArguments?.length) return;
  const construct = byteConstructor && expr.expression instanceof IdentifierExpression &&
    expr.expression.text === "i8x16" && expr.args.length === 16;
  if (!construct && (!splat || expr.args.length !== 1)) return;
  const weights: number[] = [];
  for (const arg of expr.args) {
    if (!(arg instanceof IntegerLiteralExpression)) return;
    const value = i64_to_f64(arg.value);
    if (value < 0 || value > 127) return;
    weights.push(value);
  }
  if (!construct) weights.push(...new Array<number>(15).fill(weights[0]));
  return planByteDot(weights, lanes);
}

function planByteDot(weights: number[], lanes: 2 | 4, unsigned = false, strict = false): [Half, Half] | undefined {
  const half = (start: number): Half => {
    let xor = 0n, bias = 0n;
    const products = new Map<number, Map<number, bigint>>();
    for (let i = 0; i < 8; i++) {
      const weight = weights[start + i];
      const factor = Math.abs(weight);
      // Recenter signed bytes at x + 128 or 127 - x. For unsigned
      // negative products, complement the byte to get 255 - x.
      const mask = unsigned ? (weight < 0 ? 255 : 0) : weight < 0 ? 127 : 128;
      xor |= BigInt(mask) << BigInt(i * 8);
      if (!weight) continue;
      const shift = (i % lanes) * 8;
      const offset = BigInt((i & ~(lanes - 1)) * 8);
      bias += BigInt(mask * factor) << offset;
      const masks = products.get(factor) ?? new Map<number, bigint>();
      masks.set(shift, (masks.get(shift) ?? 0n) | (255n << offset));
      products.set(factor, masks);
    }
    const coefficients = weights.slice(start, start + 8);
    // For strict filters with small weights, a constant sign
    // mask suffices. There is no sign bit from the product sum to recover.
    const belowSignBit = strict && bias !== 0n &&
      coefficients.every((weight, i) => i % 2 !== 0 || Math.abs(weight) + Math.abs(coefficients[i + 1]) <= 128);
    return { xor, bias, belowSignBit, products: [...products].map(([factor, masks]) => ({
      factor, parts: [...masks].map(([shift, mask]) => ({ shift, mask })),
    })) };
  };
  const lo = half(0), hi = half(8);
  // Keep the scalar dot when each byte would need its own multiplication.
  if (lo.products.length > 4 || hi.products.length > 4) return;
  return [lo, hi];
}

export function narrowedByteDot(
  args: readonly Expression[], method: (expr: CallExpression) => string | undefined, halfwordConstructor: boolean,
  localCoefficients?: (reference: IdentifierExpression) => readonly number[] | undefined,
) {
  if (args.length !== 2) return;
  const weights: number[] = [];
  let source: IdentifierExpression | undefined;
  let unsigned = false;
  let named = false;
  for (const [index, dot] of args.entries()) {
    if (!(dot instanceof CallExpression) || method(dot) !== "dot<i16>" || dot.args.length !== 2) return;
    const [left, right] = dot.args;
    const [extend, coeff] = left instanceof CallExpression && method(left)?.startsWith("extend_")
      ? [left, right] : [right, left];
    if (!(extend instanceof CallExpression) || extend.args.length !== 1) return;
    const [input] = extend.args;
    if (!(input instanceof IdentifierExpression)) return;
    const op = method(extend);
    if (index === 0) {
      source = input;
      unsigned = op === "extend_low<u8>";
      if (!unsigned && op !== "extend_low<i8>") return;
    } else if (source?.text !== input.text ||
        op !== (unsigned ? "extend_high<u8>" : "extend_high<i8>")) return;

    const values = coeff instanceof CallExpression
      ? halfwordCoefficients(coeff, method(coeff) === "splat<i16>", halfwordConstructor)
      : coeff instanceof IdentifierExpression ? localCoefficients?.(coeff) : undefined;
    if (!values) return;
    named ||= coeff instanceof IdentifierExpression;
    weights.push(...values);
  }
  for (let i = 0; i < weights.length; i += 2) {
    const a = weights[i], b = weights[i + 1];
    // Independent bytes attain each extremum. If the signed result fits in
    // i16, its range also fits in a rebased unsigned slot of the same size.
    const min = unsigned ? 0 : -128, max = unsigned ? 255 : 127;
    const low = Math.min(a * min, a * max) + Math.min(b * min, b * max);
    const high = Math.max(a * min, a * max) + Math.max(b * min, b * max);
    if (low < -32768 || high > 32767) return;
  }
  const plan = planByteDot(weights, 2, unsigned, true);
  return source && plan ? { source, plan, named } : undefined;
}

export function packedByteDotHalf(
  half: Half, input: string, name: string, wordType: "u16" | "u32", prefix: string,
): { steps: string; value: string } {
  if (!half.products.length) return { steps: "", value: "0" };
  const recentered = half.xor ? name + "biased" : input;
  // Two byte products fit in a 16-bit result slot. All
  // intermediate products are nonnegative and cannot carry across slots.
  // Factor out a common shift when the weights are all even.
  const factors = half.products.reduce((bits, term) => bits | term.factor, 0);
  const scale = half.products.length > 1 ? factors & -factors : 1;
  const terms = half.products.map(({ factor, parts }) => {
    const selected = parts.map(({ shift, mask }) => {
      const value = shift ? `(${recentered} >> ${shift})` : recentered;
      return `(${value} & ${literal(mask)})`;
    });
    const group = selected.length === 1 ? selected[0] : `(${selected.join(" + ")})`;
    const multiplier = factor / scale;
    return multiplier === 1 ? group : `(${group} * ${multiplier})`;
  });
  const product = name + "products";
  const base = half.xor ? `const ${recentered} = ${input} ^ ${literal(half.xor)}; ` : "";
  const top = "0x8000800080008000";
  const value = half.belowSignBit ? `(((${product} | ${top}) - ${literal(half.bias)}) ^ ${top})`
    : half.bias ? `${prefix}.unbiasByteDot<${wordType}>(${product}, ${literal(half.bias)})` : product;
  const sum = terms.join(" + ");
  return {
    steps: `${base}const ${product} = ${scale === 1 ? sum : `(${sum}) << ${Math.log2(scale)}`};`,
    value,
  };
}
