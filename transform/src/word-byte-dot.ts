import {
  CallExpression, Expression, IdentifierExpression, IntegerLiteralExpression,
} from "assemblyscript/dist/assemblyscript.js";

const byteSigns = "0x8080808080808080";
const literal = (value: bigint) => "0x" + value.toString(16);

type Product = { factor: number; parts: { shift: number; mask: bigint }[] };
type Half = { bias: bigint; products: Product[] };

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

function planByteDot(weights: number[], lanes: 2 | 4): [Half, Half] | undefined {
  const half = (start: number): Half => {
    let bias = 0n;
    const products = new Map<number, Map<number, bigint>>();
    for (let i = 0; i < 8; i++) {
      const weight = weights[start + i];
      if (!weight) continue;
      const shift = (i % lanes) * 8;
      const offset = BigInt((i & ~(lanes - 1)) * 8);
      bias += BigInt(128 * weight) << offset;
      const masks = products.get(weight) ?? new Map<number, bigint>();
      masks.set(shift, (masks.get(shift) ?? 0n) | (255n << offset));
      products.set(weight, masks);
    }
    return { bias, products: [...products].map(([factor, masks]) => ({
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
) {
  if (args.length !== 2) return;
  const weights: number[] = [];
  let source: IdentifierExpression | undefined;
  let unsigned = false;
  for (const [index, dot] of args.entries()) {
    if (!(dot instanceof CallExpression) || method(dot) !== "dot<i16>" || dot.args.length !== 2) return;
    const [extend, coeff] = dot.args;
    if (!(extend instanceof CallExpression) || extend.args.length !== 1 ||
        !(coeff instanceof CallExpression) || coeff.typeArguments?.length) return;
    const [input] = extend.args;
    if (!(input instanceof IdentifierExpression)) return;
    const op = method(extend);
    if (index === 0) {
      source = input;
      unsigned = op === "extend_low<u8>";
      if (!unsigned && op !== "extend_low<i8>") return;
    } else if (source?.text !== input.text ||
        op !== (unsigned ? "extend_high<u8>" : "extend_high<i8>")) return;

    const splat = method(coeff) === "splat<i16>" && coeff.args.length === 1;
    const construct = halfwordConstructor && coeff.expression instanceof IdentifierExpression &&
      coeff.expression.text === "i16x8" && coeff.args.length === 8;
    if (!splat && !construct) return;
    const values: number[] = [];
    for (const arg of coeff.args) {
      if (!(arg instanceof IntegerLiteralExpression)) return;
      const value = i64_to_f64(arg.value);
      if (value < 0 || value > 127) return;
      values.push(value);
    }
    weights.push(...(splat ? new Array<number>(8).fill(values[0]) : values));
  }
  if (unsigned && weights.some((w, i) => i % 2 === 0 && w + weights[i + 1] > 128)) return;
  const plan = planByteDot(weights, 2);
  return source && plan ? { source, plan, unsigned } : undefined;
}

export function packedByteDotHalf(
  half: Half, input: string, name: string, wordType: "u16" | "u32", prefix: string,
  unsigned = false,
): { steps: string; value: string } {
  if (!half.products.length) return { steps: "", value: "0" };
  const signed = unsigned ? input : name + "biased";
  // Each byte occupies the low part of its result lane. Even after
  // recentering, the largest pair is 2 * 255 * 127 and fits in 16 bits.
  const terms = half.products.map(({ factor, parts }) => {
    const selected = parts.map(({ shift, mask }) => {
      const value = shift ? `(${signed} >> ${shift})` : signed;
      return `(${value} & ${literal(mask)})`;
    });
    const group = selected.length === 1 ? selected[0] : `(${selected.join(" + ")})`;
    return factor === 1 ? group : `(${group} * ${factor})`;
  });
  const product = name + "products";
  const base = unsigned ? "" : `const ${signed} = ${input} ^ ${byteSigns}; `;
  return {
    steps: `${base}const ${product} = ${terms.join(" + ")};`,
    value: unsigned ? product : `${prefix}.unbiasByteDot<${wordType}>(${product}, ${literal(half.bias)})`,
  };
}
