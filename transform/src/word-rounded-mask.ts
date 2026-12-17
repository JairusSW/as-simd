import { CallExpression, Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { resolveWordLocals, wordStreamLoops, wordStreamName, wordStreamSetup, type WordStreamSetup } from "./word-stream-loop.js";

const relations = { lt: "<", le: "<=", gt: ">", ge: ">=" } as const;
const reverse = { lt: "gt", le: "ge", gt: "lt", ge: "le" } as const;
type Relation = keyof typeof relations;
type Lane = "f32" | "f64";
type RoundMask = {
  left: string;
  right: string;
  lane: Lane;
  relation: Relation;
  absolute: boolean;
  bound: "i32" | "u32" | "ceil" | "floor" | "trunc" | "nearest";
};

function roundingMask(value: Expression, resolve: (expr: Expression) => Expression,
  operation: (call: CallExpression) => string | undefined): RoundMask | undefined {
  const root = resolve(value);
  if (!(root instanceof CallExpression) || root.args.length !== 2) return;
  const comparison = /^(lt|le|gt|ge)<(f32|f64)>$/.exec(operation(root) ?? "");
  if (!comparison) return;
  const lane = comparison[2] as Lane;
  const unary = (expr: Expression) => {
    const call = resolve(expr);
    return call instanceof CallExpression && call.args.length === 1
      ? { method: operation(call), input: call.args[0] } : undefined;
  };
  const load = (expr: Expression) => {
    const value = unary(expr);
    return value?.method === "load" ? wordStreamName(value.input) : undefined;
  };
  for (const side of [0, 1]) {
    const relation = side === 0 ? comparison[1] as Relation : reverse[comparison[1] as Relation];
    const round = unary(root.args[side]);
    const bound = unary(root.args[1 - side]);
    if (!round || !bound) continue;
    const abs = unary(round.input);
    const absolute = round.method === `trunc<${lane}>` && abs?.method === `abs<${lane}>`;
    const floor = round.method === `floor<${lane}>` || absolute;
    if (!(floor ? relation === "lt" || relation === "ge" :
      round.method === `ceil<${lane}>` && (relation === "le" || relation === "gt"))) continue;
    const conversion = lane === "f32" ? /^convert<([iu]32)>$/ : /^convert_low<([iu]32)>$/;
    const code = conversion.exec(bound.method ?? "")?.[1] ??
      new RegExp(`^(ceil|floor|trunc|nearest)<${lane}>$`).exec(bound.method ?? "")?.[1];
    const left = load(absolute ? abs!.input : round.input), right = load(bound.input);
    if (code && left && right) return { left, right, lane, relation, absolute, bound: code as RoundMask["bound"] };
  }
  return undefined;
}

function emitRoundedMask(helper: string, form: RoundMask): string {
  const { lane, relation, absolute, bound } = form;
  const lanes = lane === "f32" ? 4 : 2;
  const size = 16 / lanes;
  const fromInteger = bound === "i32" || bound === "u32";
  const steps: string[] = [];
  for (let block = 0; block < 2; ++block) {
    const offset = block * 16;
    for (let i = 0; i < lanes; ++i) {
      const input = `load<${lane}>(a, ${offset + i * size})`;
      const cutoff = fromInteger ? `${lane}(load<${bound}>(b, ${offset + i * 4}))` :
        `${bound}<${lane}>(load<${lane}>(b, ${offset + i * size}))`;
      const test = `${absolute ? `abs<${lane}>(${input})` : input} ${relations[relation]} ${cutoff}`;
      steps.push(`const mask${block}_${i} = ${size === 4 ? "u32" : "u64"}(0) - ${size === 4 ? "u32" : "u64"}(${test});`);
    }
    for (let half = 0; half < 2; ++half) {
      const word = size === 4 ? `u64(mask${block}_${2 * half}) | (u64(mask${block}_${2 * half + 1}) << 32)` :
        `mask${block}_${half}`;
      steps.push(`store<u64>(dst, ${word}, ${offset + half * 8});`);
    }
  }
  return `
    function ${helper}(dst: usize, a: usize, b: usize, blocks: u32): u32 {
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 2 || blocks >= 0x10000000) return 0;
      const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
      const aEnd = u64(a) + span, bEnd = u64(b) + span;
      if (u64(dst) + span > limit || aEnd > limit || bEnd > limit ||
          dst > a && u64(dst) < aEnd || dst > b && u64(dst) < bEnd) return 0;
      const done = blocks & ~1;
      const stop = dst + (usize(done) << 4);
      while (dst != stop) {
        ${steps.join("\n")}
        dst += 32; a += 32; b += 32;
      }
      return done;
    }`;
}

export function streamWordRoundedMasks(fn: FunctionDeclaration, prefix: string,
  operation: (call: CallExpression) => string | undefined,
  definitions: string[], parse: (text: string) => Statement): WordStreamSetup[] {
  const setups: WordStreamSetup[] = [];
  for (const stream of wordStreamLoops(fn, 3, true)) {
    if (operation(stream.call) !== "store") continue;
    const value = stream.call.args[1];
    const resolve = resolveWordLocals(value, stream.aliases);
    const mask = resolve && roundingMask(value, resolve, operation);
    if (!mask || mask.left === mask.right || mask.left === stream.dst || mask.right === stream.dst ||
        !stream.cursors.includes(mask.left) || !stream.cursors.includes(mask.right)) continue;
    const helper = `${prefix}RoundedMask${definitions.length}`;
    definitions.push(emitRoundedMask(helper, mask));
    setups.push(wordStreamSetup(stream, [mask.left, mask.right], helper, parse));
  }
  return setups;
}
