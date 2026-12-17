import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import { forwardCopySource, repeatCopyMode } from "./pattern-fill.js";

export type WordPredicateMode = false | "all" | {
  signedExtremaOnly: boolean;
  delta32: boolean;
  byteBlend: boolean;
};

type PackedValue = {
  emit(words: readonly string[]): string;
  bits(columns: readonly number[], all: number): number | undefined;
  source?: number;
  order?: { left: number; right: number; type: string; less: boolean };
  average?: { left: number; right: number; type: string };
  subtraction?: { left: number; right: number; bits: string };
  halfwordExtremum?: "i16" | "u16";
  positiveDelta?: boolean;
  byteBlend?: boolean;
};

type EqualWordInputs = {
  left: number;
  right: number;
  result: { source: number } | { byte: number };
};

const binary = new Map([["and", "&"], ["or", "|"], ["xor", "^"], ["andnot", "& ~"]]);

export function predicateWord(prefix: string, op: string, type: string, a: string, b: string): string {
  if (type === "i64") return `${prefix}.packedWord.${op}<${type}>(${a}, ${b})`;
  if (op === "eq" || op === "ne")
    return `${prefix}.equalLaneMaskWord<${type}, ${op === "ne" ? "bool" : "i32"}>(${a}, ${b})`;
  const reverse = op === "gt" || op === "le";
  const invert = op === "le" || op === "ge";
  return `${prefix}.orderedLaneMaskWord<${type}, ${invert ? "bool" : "i32"}>(${reverse ? b : a}, ${reverse ? a : b})`;
}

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
  resolve: (expr: Expression) => Expression, arithmeticOnly: boolean, specializeEqual: boolean, wide: boolean,
  predicates: WordPredicateMode = false) {
  const sources: string[] = [];
  let budget = 16;
  let packedArithmetic = false;
  let bitwiseOnly = true;
  let hasPredicate = false;
  const deltaOption = process.env["AS_SIMD_POSITIVE_DELTA"];
  const policy = predicates && predicates !== "all" ? predicates : undefined;
  function match(value: Expression): PackedValue | undefined {
    value = resolve(value);
    if (--budget < 0 || !(value instanceof CallExpression)) return;
    const method = vector(value) ?? "";
    if (method === "load" && !value.typeArguments?.length && value.args.length === 1) {
      const source = pointer(value.args[0]);
      if (source === undefined) return;
      const prior = sources.indexOf(source);
      const index = prior < 0 ? sources.push(source) - 1 : prior;
      return { emit: words => words[index], bits: columns => columns[index], source: index };
    }
    const op = binary.get(method);
    const laneMethod = lane(value) ?? "";
    const saturation = /^(add|sub)_sat<(i8|i16)>$/.exec(laneMethod);
    const wrapping = /^(add|sub)<([iu](?:8|16|32|64))>$/.exec(laneMethod);
    const average = /^avgr<(u8|u16)>$/.exec(laneMethod);
    const predicate = predicates && /^(eq|ne|lt|le|gt|ge)<([iu](?:8|16|32)|i64)>$/.exec(laneMethod);
    const arithmetic = saturation || wrapping || average;
    const size = method === "not" ? 1 : method === "bitselect" ? 3 : op || arithmetic || predicate ? 2 : 0;
    if (!size || value.args.length !== size || (!arithmetic && !predicate && value.typeArguments?.length)) return;
    hasPredicate ||= !!predicate;
    packedArithmetic ||= !!(wrapping || average);
    bitwiseOnly &&= !arithmetic && !predicate;
    const args = value.args.map(match);
    if (!args.every(arg => arg !== undefined)) return;
    const [left, right, condition] = args;
    const order = predicate && /^(lt|le|gt|ge)$/.test(predicate[1]) && predicate[2] !== "i64" &&
      left.source !== undefined && right.source !== undefined
      ? { left: left.source, right: right.source, type: predicate[2], less: predicate[1][0] === "l" }
      : undefined;
    const selection = method === "bitselect" ? condition.order : undefined;
    const forward = selection && left.source === selection.left && right.source === selection.right;
    const reverse = selection && left.source === selection.right && right.source === selection.left;
    const averageArm = left.average ?? right?.average;
    const identityArm = left.average ? right?.source : left.source;
    const blend = selection && averageArm && identityArm !== undefined &&
      selection.type.slice(1) === averageArm.type.slice(1) &&
      (identityArm === selection.left || identityArm === selection.right) &&
      ((averageArm.left === selection.left && averageArm.right === selection.right) ||
        (averageArm.left === selection.right && averageArm.right === selection.left));
    const delta = left.subtraction ?? right?.subtraction;
    const threshold = left.subtraction ? right?.order : left.order;
    const positiveDelta = method === "and" && delta && threshold &&
      (deltaOption === "1" || deltaOption === undefined && policy &&
        (threshold.type === "u8" || threshold.type === "i16" || policy.delta32 && delta.bits === "32")) &&
      threshold.type.slice(1) === delta.bits &&
      delta.left === (threshold.less ? threshold.right : threshold.left) &&
      delta.right === (threshold.less ? threshold.left : threshold.right);
    return {
      order,
      positiveDelta: !!positiveDelta,
      byteBlend: !!(blend && selection?.type === "u8"),
      subtraction: wrapping?.[1] === "sub" && left.source !== undefined && right.source !== undefined
        ? { left: left.source, right: right.source, bits: wrapping[2].slice(1) } : undefined,
      halfwordExtremum: (forward || reverse) && (selection?.type === "i16" || selection?.type === "u16")
        ? selection.type : undefined,
      average: average && left.source !== undefined && right.source !== undefined
        ? { left: left.source, right: right.source, type: average[1] } : undefined,
      emit(words) {
        if (positiveDelta) {
          const signed = threshold.type[0] === "i" ? ", bool" : "";
          return `${prefix}.saturatingSubtractWord<u${delta.bits}${signed}>(${words[delta.left]}, ${words[delta.right]})`;
        }
        if (selection && (forward || reverse || blend)) {
          // An incoming borrow may change the comparison only for equal
          // lanes, which produce the same output whichever arm is selected.
          const maximum = blend ? ((identityArm === selection.left) === selection.less) === !!left.average :
            forward ? !selection.less : selection.less;
          const bound = `${prefix}.borrowExtremum<${selection.type}, ${maximum ? "bool" : "i32"}, bool>(${words[selection.left]}, ${words[selection.right]})`;
          if (blend && averageArm && identityArm !== undefined)
            return `${prefix}.packedWord.avgr<${averageArm.type}>(${words[identityArm]}, ${bound})`;
          return bound;
        }
        const [a, b, mask] = args.map(arg => arg.emit(words));
        if (op) return `(${a} ${op} ${b})`;
        if (saturation)
          return `${prefix}.splitSignedSaturationWord<${saturation[2]}, ${saturation[1] === "sub" ? "bool" : "i32"}>(${a}, ${b})`;
        if (wrapping) return `${prefix}.packedWord.${wrapping[1]}<${wrapping[2]}>(${a}, ${b})`;
        if (average) return `${prefix}.packedWord.avgr<${average[1]}>(${a}, ${b})`;
        if (predicate) return predicateWord(prefix, predicate[1], predicate[2], a, b);
        if (method === "not") return `~(${a})`;
        return predicates === "all" ? `${prefix}.packedWord.bitselect(${a}, ${b}, ${mask})` :
          `((${a} & ${mask}) | (${b} & ~${mask}))`;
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
        if (predicate) return;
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
  if (hasPredicate && policy) {
    const extremum = policy.signedExtremaOnly ? value.halfwordExtremum === "i16" : value.halfwordExtremum !== undefined;
    if (!extremum && !value.positiveDelta && !(policy.byteBlend && value.byteBlend)) return;
  }
  const alternatives = specializeEqual ? equalWordInputs(value, sources.length) : [];
  if (arithmeticOnly && sources.length !== 4 && !packedArithmetic && !alternatives.length && !hasPredicate) return;
  return { sources, emit: value.emit, alternatives, bitwiseOnly, hasPredicate };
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
