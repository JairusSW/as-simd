import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";

type PackedValue = (words: readonly string[]) => string;

const binary = new Map([["and", "&"], ["or", "|"], ["xor", "^"], ["andnot", "& ~"]]);

/** Match a lane-local expression that can operate on each half of a vector. */
export function indexedMultiWordMap(expr: Expression, prefix: string, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined,
  resolve: (expr: Expression) => Expression, arithmeticOnly: boolean) {
  const sources: string[] = [];
  let budget = 16;
  let packedArithmetic = false;
  function match(value: Expression): PackedValue | undefined {
    value = resolve(value);
    if (--budget < 0 || !(value instanceof CallExpression)) return;
    const method = vector(value) ?? "";
    if (method === "load" && !value.typeArguments?.length && value.args.length === 1) {
      const source = pointer(value.args[0]);
      if (source === undefined) return;
      const prior = sources.indexOf(source);
      const index = prior < 0 ? sources.push(source) - 1 : prior;
      return words => words[index];
    }
    const op = binary.get(method);
    const laneMethod = lane(value) ?? "";
    const saturation = /^(add|sub)_sat<(i8|i16)>$/.exec(laneMethod);
    const wrapping = /^(add|sub)<([iu](?:8|16|32|64))>$/.exec(laneMethod);
    const average = /^avgr<(u8|u16)>$/.exec(laneMethod);
    const arithmetic = saturation || wrapping || average;
    const size = method === "not" ? 1 : method === "bitselect" ? 3 : op || arithmetic ? 2 : 0;
    if (!size || value.args.length !== size || (!arithmetic && value.typeArguments?.length)) return;
    packedArithmetic ||= !!(wrapping || average);
    const args = value.args.map(match);
    if (args.some(arg => arg === undefined)) return;
    return words => {
      const [a, b, mask] = args.map(arg => arg!(words));
      if (op) return `(${a} ${op} ${b})`;
      if (saturation)
        return `${prefix}.splitSignedSaturationWord<${saturation[2]}, ${saturation[1] === "sub" ? "bool" : "i32"}>(${a}, ${b})`;
      if (wrapping) return `${prefix}.packedWord.${wrapping[1]}<${wrapping[2]}>(${a}, ${b})`;
      if (average) return `${prefix}.packedWord.avgr<${average[1]}>(${a}, ${b})`;
      return method === "not" ? `~(${a})` : `((${a} & ${mask}) | (${b} & ~${mask}))`;
    };
  }
  const emit = match(expr);
  if (!emit || (arithmeticOnly && !packedArithmetic) || sources.length < 2 || sources.length > 3) return;
  return { sources, emit };
}
