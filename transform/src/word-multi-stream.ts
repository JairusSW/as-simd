import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";

type PackedValue = (words: readonly string[]) => string;

const binary = new Map([["and", "&"], ["or", "|"], ["xor", "^"], ["andnot", "& ~"]]);

/** Match a lane-local expression that can operate on each half of a vector. */
export function indexedMultiWordMap(expr: Expression, prefix: string, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined,
  resolve: (expr: Expression) => Expression) {
  const sources: string[] = [];
  let budget = 16;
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
    const saturation = /^(add|sub)_sat<(i8|i16)>$/.exec(lane(value) ?? "");
    const size = method === "not" ? 1 : method === "bitselect" ? 3 : op || saturation ? 2 : 0;
    if (!size || value.args.length !== size || (!saturation && value.typeArguments?.length)) return;
    const args = value.args.map(match);
    if (args.some(arg => arg === undefined)) return;
    return words => {
      const [a, b, mask] = args.map(arg => arg!(words));
      if (op) return `(${a} ${op} ${b})`;
      if (saturation)
        return `${prefix}.splitSignedSaturationWord<${saturation[2]}, ${saturation[1] === "sub" ? "bool" : "i32"}>(${a}, ${b})`;
      return method === "not" ? `~(${a})` : `((${a} & ${mask}) | (${b} & ~${mask}))`;
    };
  }
  const emit = match(expr);
  if (!emit || sources.length < 2 || sources.length > 3) return;
  return { sources, emit };
}
