import {
  CallExpression,
  Expression,
  IntegerLiteralExpression,
  Token,
  UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import {
  integerAffine,
  type AffineStage,
  type AffineWidth,
} from "./integer-affine.js";

function literal(
  node: Expression,
  width: AffineWidth,
  signed: boolean,
): bigint | undefined {
  const negative =
    node instanceof UnaryPrefixExpression && node.operator === Token.Minus;
  const integer = negative ? node.operand : node;
  if (!(integer instanceof IntegerLiteralExpression)) return;
  const { source, start, end } = integer.range;
  const value = source.text.slice(start, end).replaceAll("_", "");
  // Reject wider values and synthetic nodes so the original argument retains
  // AssemblyScript's conversion and diagnostic behavior.
  if (!/^-?(?:0|[1-9][0-9]*|0x[0-9a-f]+|0b[01]+|0o[0-7]+)$/i.test(value)) return;
  const magnitude = BigInt(value.replace(/^-/, ""));
  const constant = negative || value.startsWith("-") ? -magnitude : magnitude;
  const limit = 1n << BigInt(signed ? width - 1 : width);
  if (constant < (signed ? -limit : 0n) || constant >= limit) return;
  return constant;
}

type LaneSelector = (call: CallExpression) => string | undefined;
type WordConstructor = (call: CallExpression) => AffineWidth | undefined;

function stages(lane: LaneSelector, shift: LaneSelector) {
  const stage = (value: Expression): AffineStage<Expression> | undefined => {
    if (!(value instanceof CallExpression)) return;
    const operation = lane(value) ?? shift(value);
    const form = /^(add|sub|mul|neg|shl)<[iu](8|16|32|64)>$/.exec(
      operation ?? "",
    );
    if (!form) return;
    const { args } = value;
    const width = Number(form[2]) as AffineWidth;
    if (form[1] === "neg") {
      if (args.length === 1)
        return { input: args[0], width, op: "rsub", constants: [0n] };
      return;
    }
    if (args.length !== 2) return;
    if (form[1] === "shl") {
      const distance = literal(args[1], 32, true);
      if (distance === undefined) return;
      return {
        input: args[0],
        width,
        op: "shift",
        constants: [1n << (distance & BigInt(width - 1))],
      };
    }
    for (const position of [1, 0]) {
      const splat = args[position];
      if (!(splat instanceof CallExpression) || splat.args.length !== 1)
        continue;
      const name = lane(splat);
      if (name !== `splat<i${width}>` && name !== `splat<u${width}>`) continue;
      const constant = literal(
        splat.args[0],
        width,
        name === `splat<i${width}>`,
      );
      if (constant === undefined) continue;
      const op = form[1] as "add" | "mul" | "sub";
      return {
        input: args[1 - position],
        width,
        op: op === "sub" && position === 0 ? "rsub" : op,
        constants: [constant],
      };
    }
    return undefined;
  };
  return stage;
}

export function wordIntegerAffine(expression: CallExpression, lane: LaneSelector, shift: LaneSelector) {
  const stage = stages(lane, shift);
  const outer = stage(expression);
  const plan = outer && integerAffine(outer, stage);
  if (
    !plan ||
    plan.cost >= plan.stages ||
    plan.scale === "zero" ||
    (plan.scale === "mul" && (!plan.multiplies || plan.width === 8))
  )
    return;
  return plan;
}

export function wordProductScale(value: Expression, lane: LaneSelector, constructor: WordConstructor) {
  if (!(value instanceof CallExpression)) return;
  const splat = /^splat<([iu])(16|32|64)>$/.exec(lane(value) ?? "");
  if (splat && value.args.length === 1) {
    const width = Number(splat[2]) as AffineWidth;
    const constant = literal(value.args[0], width, splat[1] === "i");
    if (constant !== undefined) return { width, lanes: [BigInt.asUintN(width, constant)] };
  }
  const width = constructor(value);
  if (width === undefined || value.args.length !== 128 / width) return;
  const lanes = [];
  for (const argument of value.args) {
    const constant = literal(argument, width, true);
    if (constant === undefined) return;
    lanes.push(BigInt.asUintN(width, constant));
  }
  return { width, lanes };
}

export function wordIntegerProductSum(expression: CallExpression, lane: LaneSelector,
  constructor: WordConstructor, resolve: (value: Expression) => Expression) {
  const operation = /^(add|sub)<[iu](16|32|64)>$/.exec(lane(expression) ?? "");
  if (!operation || expression.args.length !== 2) return;
  const width = Number(operation[2]) as AffineWidth;
  function product(value: Expression) {
    if (!(value instanceof CallExpression) || value.args.length !== 2) return;
    const method = lane(value);
    if (method !== `mul<i${width}>` && method !== `mul<u${width}>`) return;
    for (const i of [1, 0]) {
      const scale = wordProductScale(resolve(value.args[i]), lane, constructor);
      if (scale?.width === width) return { input: value.args[1 - i], coefficient: value.args[i], lanes: scale.lanes };
    }
    return undefined;
  }
  const left = product(expression.args[0]), right = product(expression.args[1]);
  if (!left || !right) return;
  const multipliers = Array.from({ length: 128 / width }, (_, i) => left.lanes[i % left.lanes.length]);
  if (!multipliers.every((value, i) => value === right.lanes[i % right.lanes.length])) return;
  return { left: left.input, right: right.input, coefficients: [left.coefficient, right.coefficient],
    op: operation[1], width, multipliers };
}

export function emitWordIntegerProduct(
  plan: NonNullable<ReturnType<typeof wordIntegerProductSum>>, prefix: string, input: string, output: string,
): string {
  const { width, multipliers } = plan;
  if (multipliers.every(value => value === multipliers[0])) {
    return emitWordIntegerAffine({ width, scale: "mul", biased: false, biases: [0n], multipliers }, prefix, input, output);
  }
  const [low, high] = packedProductScale(width, multipliers);
  const lane = `${prefix}.lane`;
  return `const ${output}lo = ${lane}.mul<i${width}>(${input}lo, ${input}hi, ${low}, ${high}); ` +
    `const ${output}hi = ${lane}.take_hi();`;
}

export function packedProductScale(width: AffineWidth, values: readonly bigint[]): [string, string] {
  const half = 64 / width;
  const pack = (start: number) => {
    let word = 0n;
    for (let i = 0; i < half; i++) word |= values[(start + i) % values.length] << BigInt(i * width);
    return `u64(0x${word.toString(16)})`;
  };
  return [pack(0), pack(half)];
}

export function emitWordIntegerAffine(
  plan: Pick<NonNullable<ReturnType<typeof wordIntegerAffine>>, "width" | "biased" | "scale" | "biases" | "multipliers">,
  prefix: string,
  input: string,
  output: string,
): string {
  const { width, biased, scale } = plan;
  const type = "i" + width;
  const repeat = 0xffffffffffffffffn / ((1n << BigInt(width)) - 1n);
  const pack = (constant: bigint) =>
    `u64(0x${(constant * repeat).toString(16)})`;
  const bias = pack(plan.biases[0]);
  const words = `${input}lo, ${input}hi`;
  const lane = prefix + ".lane";
  const pair = (name: string, code: string) =>
    `const ${name}lo = ${code}; const ${name}hi = ${lane}.take_hi();`;
  if (scale === "negate")
    return pair(output, `${lane}.sub<${type}>(${bias}, ${bias}, ${words})`);
  if (scale === "mul" && width === 16)
    return pair(
      output,
      `${prefix}.multiplyBroadcast(${words}, ${pack(plan.multipliers[0])}, ${bias})`,
    );
  const code = (part: "lo" | "hi") => {
    let word = input + part;
    if (scale === "mul" && width === 32) {
      // Finish each dword before repacking it, keeping the two lanes independent.
      const factor = `u32(0x${plan.multipliers[0].toString(16)})`;
      const offset = biased ? ` + u32(0x${plan.biases[0].toString(16)})` : "";
      const low = `u64(u32(${word}) * ${factor}${offset})`;
      const high = `u64(u32(${word} >> 32) * ${factor}${offset})`;
      return `${low} | (${high} << 32)`;
    }
    if (scale === "mul") word = `${word} * ${pack(plan.multipliers[0])}`;
    if (scale === "shift") {
      const bits = plan.multipliers[0].toString(2).length - 1;
      word = `(${word} << ${bits})`;
      if (width !== 64) {
        const mask = BigInt.asUintN(width, -1n << BigInt(bits));
        word = `(${word} & ${pack(mask)})`;
      }
    }
    if (biased)
      word =
        width === 64
          ? `${word} + ${bias}`
          : `${prefix}.wrappingBiasWord<${type}>(${word}, ${bias})`;
    return word;
  };
  return (
    `const ${output}lo = ${code("lo")}; const ${output}hi = ${code("hi")}; ` +
    `${prefix}.remember(${output}hi);`
  );
}
