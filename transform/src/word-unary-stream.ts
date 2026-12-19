import { appendExponentScale, floatSignFlip, unscaled, type ExponentScale, type FloatPrecision, type FloatSign } from "./float-scale.js";
import { simdTarget } from "./target.js";
import {
  BlockStatement, CallExpression, Expression, FunctionDeclaration, IfStatement,
  IntegerLiteralExpression, Statement, Token, UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import {
  emitWordCursorLoop, indexedWordLocals, resolveWordLocals, wordCursorLayout, wordIndexedSetup, wordIndexedStreams, wordStreamLoops, wordStreamName, wordStreamSetup,
  type WordStreamSetup,
} from "./word-stream-loop.js";
import { floatStreamLiteral, floatStreamMap } from "./word-float-stream.js";
import { simpleType } from "./source-tree.js";
import { equalWordInputBody, indexedMultiWordMap, type WordPredicateMode } from "./word-multi-stream.js";
import { matchWordSaturation, wordSaturationBody, type Saturation, type SaturationSchedule } from "./word-saturation-stream.js";
import type { WordHelper } from "./word-helpers.js";
import { permuteWordBytes, shuffleLaneBytes, wordPermutationCost } from "./word-byte-routing.js";
import { channelLabelWord, wordChannelLabel } from "./word-channel-label.js";
import { wordEqualRunScanner } from "./word-equal-runs.js";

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

const identity = (expr: Expression): Expression => expr;

type ShuffleSchedule = { reverse?: string; permutation?: string; indexed?: boolean };
export type CursorMapSchedule = "selected" | "portable" | "logic-three" | "word" | "tile";

/** Bound the automatic three-source schedule to direct loads and pure Boolean operators. */
function threeInputLogic(expr: Expression, resolve: (expr: Expression) => Expression,
  vector: (call: CallExpression) => string | undefined): boolean {
  let loads = 0;
  let operators = 0;
  const visit = (node: Expression): boolean => {
    const call = resolve(node);
    if (!(call instanceof CallExpression) || call.typeArguments?.length) return false;
    const method = vector(call);
    if (method === "load") {
      loads++;
      return call.args.length === 1;
    }
    const arity = method === "bitselect" ? 3 :
      method === "and" || method === "or" || method === "xor" || method === "andnot" ? 2 : 0;
    if (!arity || call.args.length !== arity || ++operators > 2) return false;
    return call.args.every(visit);
  };
  return visit(expr) && loads === 3 && (operators === 1 || operators === 2);
}

function selectedPermutation(lanes: readonly number[], profile: string): string | undefined {
  const sameHalves = lanes.slice(8).every((source, i) => source === lanes[i] + 8);
  if (sameHalves && lanes.slice(0, 8).every((source, i) => source === (i >> 2) + (i % 4) * 2))
    return profile === "arm64" ? "8" : profile === "x64-wago" ? "4" : undefined;
  const channels = lanes.slice(0, 4);
  const repeated32 = sameHalves && new Set(channels).size === 4 && channels.every(source => source >= 0 && source < 4) &&
    channels.every((source, i) => lanes[i + 4] === source + 4);
  if (repeated32) {
    if (channels[0] && channels.every((source, i) => source === (i + channels[0]) % 4))
      return profile === "x64-wago" ? "4-serial" : profile === "x64-jsc" ? "8-shifts" : "8";
    if (channels.filter((source, i) => source !== i).length === 2)
      return profile === "arm64" ? "4" : "4-serial";
  }
  // Group word-local maps when both scalar move plans are substantial enough
  // to amortize the loop. The two words may use different plans.
  const first = lanes.slice(0, 8), second = lanes.slice(8).map(lane => lane - 8);
  // Reversals have their own packed lowering and engine-specific stream
  // schedules. Do not make them enter through the generic permutation rule.
  if ([2, 4, 8].some(width => lanes.every((source, i) => source === (i ^ (width - 1))))) return;
  const cost = Math.min(wordPermutationCost(first) ?? -1, wordPermutationCost(second) ?? -1);
  // ARM64 Wago needs a higher threshold for the shorter maps. Complex
  // shuffles otherwise retain a boxed allocation without grouping.
  const minimum = profile === "arm64" && process.env["AS_SIMD_ENGINE"] === "wago" ? 13 : 7;
  if (cost < minimum) return;
  return profile === "arm64" ? "4" : "4-serial";
}

function shuffleMap(expr: CallExpression, prefix: string, injected: readonly string[],
  vector: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined,
  bindings: ReadonlyMap<string, Expression>, { reverse, permutation }: ShuffleSchedule) {
  const laneBytes = shuffleLaneBytes(expr, injected);
  if (!laneBytes) return;
  const count = 16 / laneBytes;
  if (expr.args.length !== count + 2) return;
  const loadSource = (arg: Expression) => {
    const alias = wordStreamName(arg);
    const load = alias ? bindings.get(alias) : arg;
    return load instanceof CallExpression && vector(load) === "load" &&
      !load.typeArguments?.length && load.args.length === 1 ? pointer(load.args[0]) : undefined;
  };
  const [first, second, ...indices] = expr.args;
  const binding = wordStreamName(first);
  const src = loadSource(first);
  if (!src || src !== loadSource(second) || bindings.size &&
      (bindings.size !== 1 || binding === undefined || binding !== wordStreamName(second) || !bindings.has(binding))) return;
  const lanes = indices.flatMap(literal => {
    const index = integer(literal) ?? -1;
    if (index < 0 || index >= 2 * count) return [];
    const start = (index % count) * laneBytes;
    return Array.from({ length: laneBytes }, (_, byte) => start + byte);
  });
  if (lanes.length !== 16) return;
  const width = (lanes[0] ?? -1) + 1;
  if (reverse && (width === 4 || reverse !== "8-32" && (width === 2 || width === 8)) &&
      lanes.every((lane, i) => lane === (i ^ (width - 1)))) {
    const helper = width === 2 ? "reverse16Quads" : width === 4 ? "reverse32Pair" : "reverse64";
    return { src, schedule: reverse, kind: "Reverse", apply: (word: string) => `${prefix}.${helper}(${word})` };
  }
  if (!permutation || lanes.every((lane, i) => lane === i)) return;
  const schedule = permutation === "arm64" || permutation.startsWith("x64-")
    ? selectedPermutation(lanes, permutation) : permutation;
  if (!schedule) return;
  const preferPacked = !schedule.endsWith("-shifts");
  const low = permuteWordBytes(lanes.slice(0, 8), prefix, preferPacked);
  const high = permuteWordBytes(lanes.slice(8).map(lane => lane - 8), prefix, preferPacked);
  if (low && high) return {
    src, schedule, kind: "Permute", apply: (word: string, offset = 0) => (offset & 8 ? high : low)(word),
  };
  return;
}

function unaryMap(expr: CallExpression, prefix: string, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined, pointer = wordStreamName, resolve = identity) {
  function load(value: Expression) {
    value = resolve(value);
    return value instanceof CallExpression && vector(value) === "load" && !value.typeArguments?.length &&
      value.args.length === 1 ? pointer(value.args[0]) : undefined;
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
  const bound = uniformBound(resolve(expr.args[left ? 1 : 0]), bits, lane);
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

function clampMap(expr: CallExpression, prefix: string, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined,
  resolve: (expr: Expression) => Expression, injected: readonly string[], perChannelOnly: boolean) {
  const outer = /^(min|max)<([iu])(8|16|32)>$/.exec(lane(expr) ?? "");
  if (!outer) return;
  const [, op, sign, bits] = outer;
  const width = Number(bits);
  const lanes = 128 / width;
  const constructor = `i${bits}x${lanes}`;
  const type = sign + bits;
  const normalize = (n: number) => Number(sign === "i" ? BigInt.asIntN(width, BigInt(n)) : BigInt.asUintN(width, BigInt(n)));
  function split(call: CallExpression) {
    if (call.args.length !== 2) return;
    for (let i = 0; i < 2; i++) {
      const candidate = resolve(call.args[i]);
      if (!(candidate instanceof CallExpression)) continue;
      const method = lane(candidate);
      const splat = candidate.args.length === 1 && (method === `splat<i${bits}>` || method === `splat<u${bits}>`);
      const literal = candidate.args.length === lanes && !candidate.typeArguments?.length &&
        wordStreamName(candidate.expression) === constructor && injected.includes(constructor);
      if (!splat && !literal) continue;
      const values = candidate.args.map(integer);
      if (!values.every((value): value is number => value !== undefined && Number.isSafeInteger(value))) continue;
      const bound = splat ? Array<number>(lanes).fill(normalize(values[0])) : values.map(normalize);
      return { input: resolve(call.args[1 - i]), bound };
    }
    return undefined;
  }
  const second = split(expr);
  if (!second || !(second.input instanceof CallExpression) ||
      lane(second.input) !== `${op === "min" ? "max" : "min"}<${type}>`) return;
  const first = split(second.input);
  if (!first || !(first.input instanceof CallExpression) ||
      vector(first.input) !== "load" || first.input.args.length !== 1 || first.input.typeArguments?.length) return;
  const src = pointer(first.input.args[0]);
  if (!src) return;
  const [lower, upper] = op === "min" ? [first.bound, second.bound] : [second.bound, first.bound];
  if (lower.some((value, i) => value > upper[i])) return;
  if (perChannelOnly && lower.every(value => value === lower[0]) && upper.every(value => value === upper[0])) return;
  const perWord = 64 / width;
  function pack(values: number[]) {
    const packed = values.reduce((word, value, i) => word | BigInt.asUintN(width, BigInt(value)) << BigInt(i * width), 0n);
    return `u64(0x${packed.toString(16)})`;
  }
  const bounds = [0, perWord].map(start => {
    const lo = lower.slice(start, start + perWord);
    const hi = upper.slice(start, start + perWord);
    const uniform = lo.every(value => value === lo[0]) && hi.every(value => value === hi[0]);
    return { lo: pack(lo), hi: pack(hi), helper: uniform ? "uniformClampWord" : "laneClampWord" };
  });
  return { src, apply: (word: string, offset = 0) => {
    const { lo, hi, helper } = bounds[(offset >> 3) & 1];
    return `${prefix}.${helper}<${type}>(${word}, ${lo}, ${hi})`;
  } };
}

const floatOperators = { add: "+", sub: "-", mul: "*", div: "/" } as const;
const floatBinary = /^(add|sub|mul|div)<(f32|f64)>$/;
const floatSign = /^(abs|neg)<(f32|f64)>$/;
function applySign(word: string, type: string, sign: FloatSign): string {
  const mask = type === "f32" ? "0x8000000080000000" : "0x8000000000000000";
  switch (sign) {
    case "flip": return `(${word}) ^ u64(${mask})`;
    case "clear": return `(${word}) & ~u64(${mask})`;
    case "set": return `(${word}) | u64(${mask})`;
    case "keep": return word;
  }
}

function floatMap(expr: CallExpression, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined, pointer = wordStreamName, resolve = identity,
  sampled = false) {
  const fuseSigns = process.env["AS_SIMD_WORD_FLOAT_SIGN"] !== "0";
  const chainSetting = process.env["AS_SIMD_WORD_FLOAT_SCALE_CHAINS"];
  const method = lane(expr) ?? "";
  const outer = floatBinary.exec(method) ?? (fuseSigns ? floatSign.exec(method) : null);
  if (!outer) return;
  const [, , type] = outer;
  const engine = process.env["AS_SIMD_ENGINE"];
  const scaleChains = chainSetting === "1" || (chainSetting === undefined && sampled && type === "f32" &&
    simdTarget() === "arm64" && (engine === "v8" || engine === "jsc" || engine === "wago"));
  function constant(value: Expression): string | undefined {
    value = resolve(value);
    if (!(value instanceof CallExpression) || lane(value) !== `splat<${type}>` || value.args.length !== 1) return;
    return floatStreamLiteral(value.args[0], type);
  }
  function chain(value: Expression, depth: number, extended: boolean):
    { src: string; apply: (word: string) => string; packed?: ExponentScale } | undefined {
    value = resolve(value);
    if (!(value instanceof CallExpression) || depth > (extended ? 8 : 3)) return;
    if (vector(value) === "load" && !value.typeArguments?.length && value.args.length === 1) {
      const src = pointer(value.args[0]);
      return src ? { src, apply: word => word, packed: unscaled } : undefined;
    }
    const method = lane(value) ?? "";
    const sign = fuseSigns ? floatSign.exec(method) : null;
    if (sign?.[2] === type && value.args.length === 1) {
      const input = chain(value.args[0], depth + 1, extended);
      if (!input) return;
      const negative = sign[1] === "neg";
      return {
        src: input.src,
        apply: word => negative ? `(-${input.apply(word)})` : `abs<${type}>(${input.apply(word)})`,
        packed: input.packed && { ...input.packed, sign: negative ? floatSignFlip[input.packed.sign] : "clear" },
      };
    }
    const op = floatBinary.exec(method);
    if (op?.[2] !== type || value.args.length !== 2) return;
    const left = constant(value.args[0]);
    const right = left === undefined ? constant(value.args[1]) : undefined;
    if (left === undefined && right === undefined) return;
    const input = chain(value.args[left === undefined ? 0 : 1], depth + 1, extended);
    if (!input) return;
    const symbol = floatOperators[op[1] as keyof typeof floatOperators];
    let packed: ExponentScale | undefined;
    const literal = op[1] === "mul" ? left ?? right : op[1] === "div" ? right : undefined;
    if (input.packed && literal !== undefined && (extended || type === "f32" && input.packed.steps === 0)) {
      const factor = Number(literal.slice(4, -1));
      if ((fuseSigns || factor > 0) && (extended || Math.abs(Math.fround(factor)) !== 1))
        packed = appendExponentScale(input.packed, type as FloatPrecision, factor, op[1] === "div");
    }
    return { src: input.src, apply: word => `(${left ?? input.apply(word)} ${symbol} ${right ?? input.apply(word)})`, packed };
  }
  const candidate = chain(expr, 0, scaleChains);
  const result = scaleChains && chainSetting === undefined && (candidate?.packed?.steps ?? 0) < 2
    ? chain(expr, 0, false) : candidate;
  return result && { ...result, type };
}

const scaleMask = (type: string) => type === "f32" ? "0x4000000040000000" : "0x4000000000000000";
const exponentWindow = (word: string) => `(${word} ^ (${word} << 1))`;

/** Exponents 64 through 191 can absorb any shift of at most 63 in either
 * direction. Their two high exponent bits differ in both packed lanes. */
function emitScale(prefix: string, apply: (word: string) => string, { shift, sign }: ExponentScale, width: number,
  type: string, dst: string, src: string): string {
  const words = Array.from({ length: width * 2 }, (_, index) => "word" + index);
  const bias = type === "f32" ? (BigInt(Math.abs(shift)) << 23n) * 0x100000001n : BigInt(Math.abs(shift)) << 52n;
  const op = shift < 0 ? "-" : "+";
  const declarations = words.map((word, index) => `const ${word} = load<u64>(${src}, ${index * 8});`);
  const stores = (value: (word: string) => string) =>
    words.map((word, index) => `store<u64>(${dst}, ${value(word)}, ${index * 8});`).join("\n");
  const fast = stores(word => applySign(shift ? `${word} ${op} u64(0x${bias.toString(16)})` : word, type, sign));
  const fallback = stores(word => type === "f64" ? `reinterpret<u64>(${apply(`${prefix}.float64(${word})`)})` :
    `${prefix}.packFloat32(${apply(`${prefix}.float32(${word}, 0)`)}, ${apply(`${prefix}.float32(${word}, 32)`)})`);
  return `
    ${declarations.join("\n")}
    if ((${words.map(exponentWindow).join(" & ")} & ${scaleMask(type)}) == ${scaleMask(type)}) {
      ${fast}
    } else {
      ${fallback}
    }
  `;
}

/** Guard whole spans once, then run independent lanes with bounded unrolling. */
export function streamWordUnary(fn: FunctionDeclaration, prefix: string,
  { width: wordWidth, schedule: unarySchedule }: { width: number; schedule?: string }, floatWidth: number,
  floatMemory: string, binaryWidth: number, binaryMemory: string, binaryPreset: string | undefined,
  scaleSchedule: string | undefined, indexed: false | "all" | "v8" | "jsc" | "wago" | "predicate",
  specializeEqual: boolean,
  vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined,
  resolveHelper: (call: CallExpression) => WordHelper | undefined,
  definitions: string[], statement: (text: string) => Statement,
  shuffleStreams: ShuffleSchedule, injected: readonly string[],
  saturationSchedule?: (sat: Saturation) => SaturationSchedule | undefined,
  cursorMaps?: CursorMapSchedule, clampSchedule?: { width: number; perChannelOnly: boolean },
  predicateStreams: WordPredicateMode = false, channelLabels?: (name: string) => boolean,
  scannedLoops?: ReadonlySet<Statement>): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  const clampWidth = clampSchedule?.width ?? 0;
  const indexedTail = process.env["AS_SIMD_WORD_INDEXED_TAIL"];
  const byteStrideMode = process.env["AS_SIMD_WORD_BYTE_STRIDE"];
  const byteStride = byteStrideMode === "1" || byteStrideMode === undefined && indexed !== "all";
  const multiSetting = process.env["AS_SIMD_WORD_INDEXED_MULTI"];
  const cursorSetting = process.env["AS_SIMD_WORD_CURSOR_ARITHMETIC"];
  const equalSetting = process.env["AS_SIMD_WORD_EQUAL_RUNS"];
  const equalRuns = equalSetting === "1" && process.env["AS_SIMD_BULK_MEMORY"] !== "0";
  const tunedEqualRuns = equalSetting === undefined && cursorMaps === "selected" && process.env["AS_SIMD_BULK_MEMORY"] !== "0";
  const cursorAll = cursorSetting === "all";
  const cursorArithmetic = wordWidth && (cursorSetting === "1" || cursorAll);
  const cursorBulk = wordWidth && specializeEqual && cursorSetting === undefined;
  const engine = process.env["AS_SIMD_ENGINE"];
  const simpleFloatUnary = (simdTarget() === "x64" || engine === undefined) && process.env["AS_SIMD_WORD_FLOAT_STREAM"] === undefined;
  const cursorHalfwordDifference = wordWidth !== 0 && cursorSetting === undefined &&
    simdTarget() === "arm64" && (engine === "v8" || engine === "jsc");
  const wideSetting = process.env["AS_SIMD_WORD_WIDE_MAPS"];
  const selectedWide = wordWidth !== 0 && (wideSetting === "selected" ||
    wideSetting === undefined && indexed !== false && indexed !== "all");
  const wide = wordWidth !== 0 && (wideSetting === "1" || selectedWide);
  const stageMulti = engine === "wago";
  const packedWidth = wordWidth || (predicateStreams ? 4 : 0);
  const multiWidth = stageMulti ? Math.min(packedWidth, 2) : packedWidth;
  const cursorLocals = cursorMaps === "word" || cursorMaps === "tile" || cursorMaps === "portable";
  const logicThreeOnly = cursorMaps === "logic-three";
  const selectedCursorMaps = cursorMaps === "selected" || cursorMaps === "portable" || logicThreeOnly;
  const hasShuffle = !!(shuffleStreams.reverse || shuffleStreams.permutation);
  const loops = wordWidth || floatWidth || hasShuffle || clampWidth || channelLabels
    ? wordStreamLoops(fn, 2, hasShuffle || !!clampWidth || !!channelLabels || floatWidth !== 0) : [];
  if (clampWidth) loops.push(...wordStreamLoops(fn, 1, true));
  if (binaryWidth || cursorArithmetic || cursorBulk || cursorHalfwordDifference || cursorMaps || predicateStreams || equalRuns)
    loops.push(...wordStreamLoops(fn, 3, !!predicateStreams || binaryWidth !== 0 || cursorLocals));
  if (wide || cursorMaps || cursorBulk || predicateStreams || cursorArithmetic && (cursorAll || specializeEqual))
    loops.push(...wordStreamLoops(fn, 4, !!predicateStreams || cursorLocals));
  if (wide) loops.push(...wordStreamLoops(fn, 5));
  const indexedCandidates = indexed || (hasShuffle || clampWidth) && shuffleStreams.indexed;
  for (const stream of [...loops, ...(indexedCandidates ? wordIndexedStreams(fn, true, true, byteStride) : [])]) {
    if (vector(stream.call) !== "store" || stream.call.typeArguments?.length) continue;
    if (scannedLoops?.has(stream.loop)) continue;
    const forLoop = "pointer" in stream ? stream : undefined;
    const named = !!forLoop?.locals.length;
    const pointer = forLoop?.pointer ?? wordStreamName;
    const value = stream.call.args[1];
    const shuffle = hasShuffle && value instanceof CallExpression
      ? shuffleMap(value, prefix, injected, vector, pointer, "aliases" in stream
        ? stream.aliases : new Map(forLoop?.locals.map(local => [local.name, local.initializer])), shuffleStreams) : undefined;
    const aliases = "aliases" in stream ? stream.aliases : undefined;
    const regularResolve = forLoop && named && !shuffle ? indexedWordLocals(forLoop) :
      aliases?.size && !shuffle ? resolveWordLocals(value, aliases) : identity;
    const resolve = regularResolve ?? (predicateStreams && (forLoop ? indexedWordLocals(forLoop, true) :
      aliases?.size ? resolveWordLocals(value, aliases, true) : undefined));
    if (!resolve) continue;
    const expr = resolve(stream.call.args[1]);
    if (!(expr instanceof CallExpression)) continue;
    const label = channelLabels && wordChannelLabel(expr, lane(expr) ?? "", lane, channelLabels, resolve);
    const labelSrc = label && label.input instanceof CallExpression && vector(label.input) === "load" &&
      !label.input.typeArguments?.length && label.input.args.length === 1 && pointer(label.input.args[0]);
    const labels = label && labelSrc ? {
      src: labelSrc, apply: (word: string, offset = 0) =>
        channelLabelWord(label, prefix, word, offset & 8 ? 64 / label.bits : 0),
    } : undefined;
    const clamp = clampSchedule && !shuffle
      ? clampMap(expr, prefix, vector, lane, pointer, resolve, injected, clampSchedule.perChannelOnly) : undefined;
    const predicateOnly = !regularResolve || !!aliases?.size || !!forLoop && indexed === "predicate";
    const floatAliases = !!regularResolve && !!aliases?.size && (floatWidth !== 0 || binaryWidth !== 0);
    const cursorAliases = cursorLocals && !!regularResolve && !!aliases?.size;
    if (!shuffle && !clamp && !labels && (predicateOnly && !predicateStreams && !floatAliases && !cursorAliases || forLoop && !indexed ||
        "cursors" in stream && stream.cursors.length === 1)) continue;
    const tryMulti = multiSetting === "1" || multiSetting === undefined && (indexed === "all" || named);
    const mayUseWide = wide && (!selectedWide || !forLoop || vector(expr) === "bitselect");
    const halfwordDifference = cursorHalfwordDifference && !forLoop && lane(expr) === "sub<i16>" &&
      expr.args.every(arg => arg instanceof CallExpression && vector(arg) === "load");
    const mapOperation = cursorMaps && lane(expr);
    const mapMethod = cursorMaps && vector(expr);
    const directLoad = (arg: Expression): boolean => {
      const value = resolve(arg);
      return value instanceof CallExpression && vector(value) === "load";
    };
    const directLoads = (call: CallExpression): boolean => call.args.every(directLoad);
    const operation = lane(expr) ?? "";
    const tunedResidual = tunedEqualRuns &&
      (/^sub<[iu]8>$/.test(operation) || engine === "jsc" && operation === "sub_sat<i16>");
    const equalRun = !forLoop && expr.args.length === 2 && directLoads(expr) &&
      (tunedResidual ||
       equalRuns && (vector(expr) === "xor" || /^(sub<[iu](8|16|32|64)>|sub_sat<i(8|16)>)$/.test(operation)));
    const halfwordSub = mapOperation === "sub<i16>" || mapOperation === "sub<u16>";
    // Restrict the automatic schedule to measured operation shapes.
    const xorTree = selectedCursorMaps && mapMethod === "xor" && expr.args.some(directLoad) &&
      expr.args.some(arg => {
        const value = resolve(arg);
        return value instanceof CallExpression && vector(value) === "xor" && directLoads(value);
      });
    const logicTree = selectedCursorMaps && engine === "wago" && threeInputLogic(expr, resolve, vector);
    const cursorMap = equalRun ? "word" : !forLoop && (selectedCursorMaps
      ? (xorTree || logicTree || !logicThreeOnly && (mapMethod === "andnot" || mapMethod === "xor" ||
          halfwordSub || mapOperation === "avgr<u16>") && directLoads(expr)) && "word"
      : cursorMaps);
    const tryCursor = cursorArithmetic || cursorBulk || mayUseWide || halfwordDifference || cursorMap || predicateStreams;
    const multiCandidate = !shuffle && !clamp && !labels && (packedWidth || cursorMap) && (forLoop ? tryMulti || multiSetting === undefined || mayUseWide : tryCursor)
      ? indexedMultiWordMap(expr, prefix, vector, lane, pointer, resolve,
        forLoop ? !tryMulti : !cursorAll && !cursorMap, specializeEqual, mayUseWide, predicateStreams) : undefined;
    const wideCandidate = multiCandidate?.sources.length === 4;
    const scheduledMap = cursorMap && multiCandidate && (equalRun ? multiCandidate.sources.length === 2 : selectedCursorMaps
      ? multiCandidate.sources.length === 3
        ? multiCandidate.sources.includes(stream.dst) ? xorTree && !logicThreeOnly : logicTree && multiCandidate.bitwiseOnly
        : !logicThreeOnly && multiCandidate.sources.length === 2
      : multiCandidate.bitwiseOnly ||
        (halfwordSub || /^avgr<u(?:8|16)>$/.test(mapOperation ?? "")) && directLoads(expr));
    // The cursor tail must advance every original input cursor exactly once.
    const multi = multiCandidate && (!(predicateOnly && !cursorAliases || !wordWidth && !cursorMap) || multiCandidate.hasPredicate) &&
      (!selectedWide || !wideCandidate || multiCandidate.bitwiseOnly) && (!("cursors" in stream) ||
      (scheduledMap || cursorArithmetic || halfwordDifference || wideCandidate || multiCandidate.hasPredicate ||
        multiCandidate.sources.length === 3 && multiCandidate.alternatives.length > 0) &&
      new Set([stream.dst, ...multiCandidate.sources]).size === stream.cursors.length) ? multiCandidate : undefined;
    if (!multi && predicateOnly && !shuffle && !clamp && !labels && !floatAliases) continue;
    const method = forLoop ? lane(expr) : undefined;
    if (forLoop && indexed !== "all" && !multi && !shuffle && !clamp && !labels) {
      const byteMap = method === "add_sat<u8>" || method === "gt<u8>";
      const magnitude = (indexed === "v8" || named) && method === "abs<i16>";
      const floatMap = (method === "add<f32>" || method === "mul<f32>") &&
        expr.args.map(resolve).every(arg => arg instanceof CallExpression && (vector(arg) === "load" || lane(arg) === "splat<f32>"));
      if (!byteMap && !magnitude && !floatMap) continue;
    }
    const binary = !shuffle && !clamp && !labels && !multi && binaryWidth && (forLoop ? indexed === "all" && !named :
      "cursors" in stream && stream.cursors.length !== 2)
      ? floatStreamMap(expr, prefix, vector, lane, resolveHelper, pointer, resolve) : undefined;
    const single = !multi && !binary && (forLoop || "cursors" in stream && stream.cursors.length === 2);
    if (binary && binaryPreset) {
      const ops = binary.operations;
      // Default only the operation families with gains at both measured sizes.
      const pseudoBounds = binary.type === "f32" && ops.length === 2 && ops.includes("pmin") && ops.includes("pmax");
      const gridRounding = binary.type === "f64" && ops.includes("ceil") && ops.includes("floor");
      const mix = binary.type === "f32" && (ops.length === 1 && ops[0] === "sub" ||
        ops.length === 2 && ops[0] === "mul" && ops[1] === "add");
      if (!(binaryPreset === "arithmetic" && mix || binaryPreset === "v8" && pseudoBounds || binaryPreset === "wago" && gridRounding)) continue;
    }
    const floatOperationAllowed = !simpleFloatUnary || /^(add|mul)<f32>$/.test(lane(expr) ?? "");
    const float = !shuffle && !clamp && !labels && single && floatWidth && floatOperationAllowed
      ? floatMap(expr, vector, lane, pointer, resolve, scaleSchedule === "sample") : undefined;
    const unary = shuffle ?? clamp ?? labels ?? float ??
      (single && wordWidth && !predicateOnly ? unaryMap(expr, prefix, vector, lane, pointer, resolve) : undefined);
    const sources = multi?.sources ?? binary?.sources ?? (unary ? [unary.src] : []);
    if (!sources.length || sources.some(src => (!multi && !clamp && src === stream.dst) ||
        "cursors" in stream && !stream.cursors.includes(src))) continue;
    const sat = multi && saturationSchedule && matchWordSaturation(expr, vector, lane, pointer, resolve);
    const schedule = sat && saturationSchedule ? saturationSchedule(sat) : undefined;
    const scheduledWidth = scheduledMap ? cursorMap === "word" ? 4 : 2 : multiWidth;
    const width = shuffle ? Number(shuffle.schedule.split("-")[0]) : clamp ? clampWidth : labels ? 4 : multi ? scheduledWidth :
      binary ? binaryWidth : float ? floatWidth : wordWidth;
    const type = binary?.type ?? float?.type ?? "u64";
    const stride = type === "f32" ? 4 : 8;
    const name = `${prefix}${shuffle?.kind ?? (clamp ? "Clamp" : labels ? "Label" : multi ? "MultiWord" : binary ? "FloatBinary" : float ? "Float" : "Unary")}Stream${definitions.length}`;
    const params = ["src", "mix", "mask", "extra"].slice(0, sources.length);
    const equal = multi?.alternatives.length ? equalWordInputBody(multi.alternatives, params, prefix) : "";
    const signature = `dst: usize, ${params.map(src => `${src}: usize`).join(", ")}, blocks: u32`;
    const outside = [...params.map(src => `${src}End > limit`), "u64(dst) + span > limit"].join(" || ");
    const checkedSpan = `
        if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 16 || blocks >= 0x10000000) return 0;
        const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
        ${params.map(src => `const ${src}End = u64(${src}) + span;`).join("\n")}`;
    if (selectedWide && multi && sources.length === 4 && "cursors" in stream) {
      if (!equal) continue;
      const aliases = multi.alternatives.map(({ left, right }) => `${sources[left]} == ${sources[right]}`).join(" || ");
      definitions.push(`
        function ${name}(${signature}): u32 {${checkedSpan}
          if (${outside}) return 0;${equal}
          return 0;
        }
      `);
      // Run only the guarded bulk shortcut before the original ordered loop.
      if (fn.body instanceof BlockStatement && fn.body.statements.at(-1) === stream.loop &&
          simpleType(fn.signature.returnType, "void")) {
        const args = [stream.dst, ...sources, stream.blocks].join(", ");
        const setup = statement(`if ((${aliases}) && ${name}(${args}) != 0) return;`);
        result.push({ loop: stream.loop, setup });
      } else {
        result.push(wordStreamSetup(stream, sources, name, text => statement(`if (${aliases}) ${text}`)));
      }
      continue;
    }
    const memory = binary ? binaryMemory : floatMemory;
    const packed = memory === "words" && type === "f32";
    const scale = float && scaleSchedule && float.packed?.steps ? float.packed : undefined;
    const sign = float?.packed?.steps === 0 ? float.packed.sign : undefined;
    const laneBytes = packed || sign ? 8 : stride;
    const floatOperation = float && lane(expr);
    const pairedFloat = packed && !scale && (floatOperation === "add<f32>" || floatOperation === "mul<f32>") &&
      expr.args.map(resolve).every(arg => arg instanceof CallExpression &&
        (vector(arg) === "load" || lane(arg) === "splat<f32>"));
    const inPlaceBitwise = multi !== undefined && multi.bitwiseOnly && sources.length === 3 && sources.includes(stream.dst);
    // Keep the two input displacements fixed across the grouped subtraction.
    const preferredLayout = multi && (halfwordDifference || scheduledMap) ? "relative" : undefined;
    const layout = wordCursorLayout(pairedFloat || inPlaceBitwise) ?? preferredLayout;
    function emit(inputs: readonly string[], dst: string, bytes: number, backwards: boolean, start = 0): string {
      if (shuffle?.schedule.endsWith("-serial") && !backwards)
        return Array.from({ length: bytes / 8 }, (_, i) => {
          const offset = i * 8;
          if (shuffle.kind === "Reverse")
            return `store<u64>(${dst}, ${shuffle.apply(`load<u64>(${inputs[0]}, ${offset})`, offset)}, ${offset});`;
          const word = `${name}Word${offset}`;
          return `const ${word} = load<u64>(${inputs[0]}, ${offset}); store<u64>(${dst}, ${shuffle.apply(word, offset)}, ${offset});`;
        }).join("\n");
      if (multi && (scheduledMap ? cursorMap === "word" || backwards : stageMulti && !multi.hasPredicate)) {
        // On the checked span, forward 64-bit stores cannot affect a
        // future load. Keep only the active word live in the group.
        if (!backwards)
          return Array.from({ length: bytes / 8 }, (_, i) => {
            const offset = i * 8;
            const value = multi.emit(inputs.map(src => `load<u64>(${src}, ${offset})`));
            return `store<u64>(${dst}, ${value}, ${offset});`;
          }).join("\n");
        // The ordered tail must capture all inputs before checking the
        // high destination half with its first store.
        const words = inputs.map((src, i) => [0, 8].map(offset => ({
          name: `${name}Input${i}Word${offset}`, load: `load<u64>(${src}, ${offset})`,
        })));
        return [
          ...words.flat().map(word => `const ${word.name} = ${word.load};`),
          ...[1, 0].map(half => `store<u64>(${dst}, ${multi.emit(words.map(pair => pair[half].name))}, ${half * 8});`),
        ].join("\n");
      }
      const computes: string[] = [];
      const stores: string[] = [];
      const apply = (args: string[], temp: string) =>
        multi ? multi.emit(args) : binary ? binary.emit(args, temp, computes) : unary!.apply(args[0]);
      for (let offset = start; offset < start + bytes; offset += laneBytes) {
        const lane = `${name}Lane${offset}`;
        if (sign) {
          computes.push(`const ${lane} = ${applySign(`load<u64>(${inputs[0]}, ${offset})`, type, sign)};`);
          stores.push(`store<u64>(${dst}, ${lane}, ${offset});`);
        } else if (packed) {
          const words = inputs.map((src, i) => {
            const raw = `${lane}Word${i || ""}`;
            computes.push(`const ${raw} = load<u64>(${src}, ${offset});`);
            return raw;
          });
          const lo = apply(words.map(raw => `${prefix}.float32(${raw}, 0)`), `${lane}Low`);
          const hi = apply(words.map(raw => `${prefix}.float32(${raw}, 32)`), `${lane}High`);
          computes.push(`const ${lane} = ${prefix}.packFloat32(${lo}, ${hi});`);
          stores.push(`store<u64>(${dst}, ${lane}, ${offset});`);
        } else {
          const values = inputs.map((src, i) => {
            const load = `load<${type}>(${src}, ${offset})`;
            if (!binary && !multi && shuffle?.kind !== "Permute") return load;
            const local = `${lane}Input${i}`;
            computes.push(`const ${local} = ${load};`);
            return local;
          });
          computes.push(`const ${lane} = ${shuffle ? shuffle.apply(values[0], offset) :
            clamp ? clamp.apply(values[0], offset) : labels ? labels.apply(values[0], offset) : apply(values, lane)};`);
          stores.push(`store<${type}>(${dst}, ${lane}, ${offset});`);
        }
      }
      return [...computes, ...(backwards ? stores.reverse() : stores)].join("\n");
    }
    const cursors = [...params, "dst"];
    const wordUnary = !shuffle && !clamp && !labels && !float && !binary && !multi;
    const orderedUnary = wordUnary && (unarySchedule === "ordered" || unarySchedule === "serial");
    const stagedFloat = (binary || float) && memory === "staged";
    const serialFloat = (binary || float) && memory === "serial";
    const normalLoop = emitWordCursorLoop(cursors, width, layout, addresses => {
      const inputs = addresses.slice(0, -1), dst = addresses.at(-1)!;
      if (serialFloat || orderedUnary && unarySchedule === "serial")
        return Array.from({ length: width * 16 / laneBytes }, (_, i) => emit(inputs, dst, laneBytes, false, i * laneBytes)).join("\n");
      // Retire one vector before starting the next. The fast path has
      // already ruled out overlap that would change a later read.
      return stagedFloat
        ? Array.from({ length: width }, (_, i) => emit(inputs, dst, 16, false, i * 16)).join("\n")
        : emit(inputs, dst, width * 16, false);
    });
    const scan = equalRun && multi && scheduledMap
      ? `if (done >= 4096 && ${name}Scan(dst, src, mix, usize(done) << 4)) return done;` : "";
    if (scan) {
      // The caller proves bounds and forward-safe overlap before a
      // 64-byte group can skip its original per-lane arithmetic.
      definitions.push(wordEqualRunScanner(name + "Scan",
        (a, b, dst) => emit([`(${a})`, `(${b})`], `(${dst})`, 64, false)));
    }
    const scaleLoop = float && scale && emitWordCursorLoop(cursors, width, layout,
      ([src, dst]) => emitScale(prefix, float.apply, scale, width, type, dst, src));
    const sampled = scaleSchedule === "sample";
    const fastLoop = !scaleLoop ? normalLoop : sampled ? `
      if (blocks >= 64) {
        let eligible = 0;
        const stride = (usize(done) >> 2) << 4;
        for (let i: usize = 0; i < 4; ++i) {
          // Shift the phase of successive probes so periodic data does not
          // lead each probe to the same pair of samples.
          const word = load<u64>(src + i * (stride + 8));
          eligible += i32((${exponentWindow("word")} & ${scaleMask(type)}) == ${scaleMask(type)});
        }
        const last = load<u64>(src + (usize(done) << 4) - 8);
        if (eligible + i32((${exponentWindow("last")} & ${scaleMask(type)}) == ${scaleMask(type)}) >= 4) {
          ${scaleLoop}
          return done;
        }
      }
      ${normalLoop}
    ` : scaleSchedule !== "probe" ? scaleLoop : `
      const first = load<u64>(src);
      const middle = load<u64>(src + ((usize(done) >> 1) << 4));
      const last = load<u64>(src + (usize(done) << 4) - 8);
      if ((${["first", "middle", "last"].map(exponentWindow).join(" & ")} & ${scaleMask(type)}) == ${scaleMask(type)}) {
        ${scaleLoop}
      } else {
        ${normalLoop}
      }
    `;
    // Wago's indexed loop already has live range state. Clamp one word at a
    // time without carrying the sample statistics and alternate loop.
    const overlap = params.map(src => `(dst > ${src} && u64(dst) < ${src}End)`).join(" || ");
    definitions.push(sat && schedule
      ? wordSaturationBody(sat, name, prefix, stageMulti && schedule === "wago-adaptive" ? "bound" : schedule,
        stageMulti, equal) : `
      function ${name}(${signature}): u32 {${checkedSpan}
        ${equal ? `if (${outside}) return 0;${equal}\n        if (${overlap}) return 0;`
          : `if (${outside} || ${overlap}) return 0;`}
        const done = blocks & ${~(width - 1)};
        const stop = dst + (usize(done) << 4);
        ${scan}
        ${fastLoop}
        return done;
      }
    `);
    if ("pointer" in stream) {
      // Named values previously allocated in the ordered path. For inlined
      // byte thresholds, JavaScriptCore still favors its existing tail.
      const defaultTail = multi || named || method === "add_sat<u8>" || method === "add<f32>" ||
        method === "gt<u8>" && indexed !== "jsc";
      const ordered = indexedTail === "1" || indexedTail === undefined && (clamp || labels || multi || indexed !== "all" && defaultTail)
        ? `${name}Ordered` : undefined;
      if (ordered) {
        // Capture the whole source vector and check the last destination lane
        // first, so a trapping vector store leaves all its bytes unchanged.
        const cursors = ["dst", ...params];
        definitions.push(`
          function ${ordered}(${signature}): void {
            let done = ${name}(${[...cursors, "blocks"].join(", ")});
            const offset = usize(done) << 4;
            ${cursors.map(cursor => `${cursor} += offset;`).join("\n")}
            for (; done < blocks; ++done) {
              ${emit(params, "dst", 16, true)}
              ${cursors.map(cursor => `${cursor} += 16;`).join("\n")}
            }
          }
        `);
      }
      result.push(wordIndexedSetup(stream, sources, name, statement, ordered));
      continue;
    }
    if (wordUnary && !orderedUnary) {
      result.push(wordStreamSetup(stream, sources, name, statement));
      continue;
    }
    // ARM64 Wago's small resident spans favor the original vector loop.
    const smallLogic = logicThreeOnly && logicTree && multi?.sources.length === 3 &&
      !multi.sources.includes(stream.dst) ? ` || ${stream.blocks} < 65536` : "";
    const replacement = wordStreamSetup(stream, sources, name, setup => statement(`{
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4${smallLogic}) {} else {
        ${setup}
        while (${stream.blocks}--) {
          ${emit(sources, stream.dst, 16, true)}
          ${[...new Set([...sources, stream.dst])].map(src => `${src} += 16;`).join("\n")}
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
