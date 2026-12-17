import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import { forwardCopySource, repeatCopyMode } from "./pattern-fill.js";

type PackedValue = {
  emit(words: readonly string[]): string;
  bits(columns: readonly number[], all: number): number | undefined;
};

type EqualWordInputs = {
  left: number;
  right: number;
  result: { source: number } | { byte: number };
};

const binary = new Map([["and", "&"], ["or", "|"], ["xor", "^"], ["andnot", "& ~"]]);

function equalWordInputs(value: PackedValue, count: number): EqualWordInputs[] {
  const alternatives: EqualWordInputs[] = [];
  const all = count === 4 ? 0xffff : 0xff;
  const inputs = count === 4 ? [0xaaaa, 0xcccc, 0xf0f0, 0xff00] : [0xaa, 0xcc, 0xf0].slice(0, count);
  for (let left = 0; left < count; ++left) {
    for (let right = left + 1; right < count; ++right) {
      // Each column represents one source bit in the possible rows.
      // Copy the left column to the right to model equal source pointers.
      const columns = inputs.slice();
      columns[right] = columns[left];
      const bits = value.bits(columns, all);
      if (bits === 0 || bits === all) {
        alternatives.push({ left, right, result: { byte: bits & 255 } });
      } else {
        const source = columns.indexOf(bits ?? -1);
        if (source >= 0) alternatives.push({ left, right, result: { source } });
      }
    }
  }
  return alternatives;
}

/** Match a lane-local expression that can operate on each half of a vector. */
export function indexedMultiWordMap(expr: Expression, prefix: string, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined,
  resolve: (expr: Expression) => Expression, arithmeticOnly: boolean, specializeEqual: boolean, wide: boolean) {
  const sources: string[] = [];
  let budget = 16;
  let packedArithmetic = false;
  let bitwiseOnly = true;
  function match(value: Expression): PackedValue | undefined {
    value = resolve(value);
    if (--budget < 0 || !(value instanceof CallExpression)) return;
    const method = vector(value) ?? "";
    if (method === "load" && !value.typeArguments?.length && value.args.length === 1) {
      const source = pointer(value.args[0]);
      if (source === undefined) return;
      const prior = sources.indexOf(source);
      const index = prior < 0 ? sources.push(source) - 1 : prior;
      return { emit: words => words[index], bits: columns => columns[index] };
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
    bitwiseOnly &&= !arithmetic;
    const args = value.args.map(match);
    if (!args.every(arg => arg !== undefined)) return;
    return {
      emit(words) {
        const [a, b, mask] = args.map(arg => arg.emit(words));
        if (op) return `(${a} ${op} ${b})`;
        if (saturation)
          return `${prefix}.splitSignedSaturationWord<${saturation[2]}, ${saturation[1] === "sub" ? "bool" : "i32"}>(${a}, ${b})`;
        if (wrapping) return `${prefix}.packedWord.${wrapping[1]}<${wrapping[2]}>(${a}, ${b})`;
        if (average) return `${prefix}.packedWord.avgr<${average[1]}>(${a}, ${b})`;
        return method === "not" ? `~(${a})` : `((${a} & ${mask}) | (${b} & ~${mask}))`;
      },
      bits(columns, all) {
        const [a, b, mask] = args.map(arg => arg.bits(columns, all));
        if (a === undefined) return;
        if (method === "not") return a ^ all;
        if (b === undefined) return;
        if (method === "and") return a & b;
        if (method === "or") return a | b;
        if (method === "xor") return a ^ b;
        if (method === "andnot") return a & ~b;
        if (method === "bitselect") return mask === undefined ? undefined : (a & mask) | (b & ~mask);
        if (average) return a === b ? a : undefined;
        const arithmeticOp = (wrapping ?? saturation)?.[1];
        if (arithmeticOp === "sub" && a === b) return 0;
        if (b === 0) return a;
        if (arithmeticOp === "add" && a === 0) return b;
        return undefined;
      },
    };
  }
  const value = match(expr);
  if (!value || sources.length < 2 || sources.length > (wide ? 4 : 3)) return;
  const alternatives = specializeEqual ? equalWordInputs(value, sources.length) : [];
  if (arithmeticOnly && sources.length !== 4 && !packedArithmetic && !alternatives.length) return;
  return { sources, emit: value.emit, alternatives, bitwiseOnly };
}

/** Emit whole-span replacements after all the original loads are proven in bounds. */
export function equalWordInputBody(alternatives: readonly EqualWordInputs[], params: readonly string[], prefix: string): string {
  const repeat = repeatCopyMode() !== undefined;
  return alternatives.map(({ left, right, result }) => {
    const same = `${params[left]} == ${params[right]}`;
    if ("byte" in result) return `
      if (${same}) {
        memory.fill(dst, ${result.byte}, usize(span));
        return blocks;
      }`;
    const src = params[result.source];
    const ordered = repeat ? `dst - ${src} >= 16` : `u64(dst) >= ${src}End`;
    const copy = forwardCopySource("dst", src, "usize(span)", prefix, repeat);
    return `
      if (${same} && (dst <= ${src} || ${ordered})) {
        if (dst != ${src}) {
          ${copy}
        }
        return blocks;
      }`;
  }).join("\n");
}
