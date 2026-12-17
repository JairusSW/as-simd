import {
  CallExpression, type Expression, type FunctionDeclaration, IntegerLiteralExpression,
  ParenthesizedExpression, type Statement, Token, UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import { factorBoxWeights, groupBoxRows, type BoxGroup } from "./box-sums.js";
import { resolveWordLocals, wordStreamLoops, wordStreamName, wordStreamSetup, type WordStreamSetup } from "./word-stream-loop.js";

type Method = (call: CallExpression) => string | undefined;
type Box = {
  rows: string[]; starts: number[]; bits: number; bias: number;
  shift?: { amount: number; type: string };
  groups: BoxGroup[];
};

function literal(expr: Expression): number | undefined {
  if (expr instanceof IntegerLiteralExpression) {
    const value = i64_to_f64(expr.value);
    return Number.isSafeInteger(value) ? value : undefined;
  }
  if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus &&
      expr.operand instanceof IntegerLiteralExpression) {
    const value = literal(expr.operand);
    if (value !== undefined) return -value;
  }
  return undefined;
}

function matchBox(expr: Expression, aliases: ReadonlyMap<string, Expression>, vector: Method, lane: Method): Box | undefined {
  const locals = resolveWordLocals(expr, aliases, true);
  if (!locals) return;
  const peel = (value: Expression) => {
    for (let i = 0; i < 24; i++) {
      const next = value instanceof ParenthesizedExpression ? value.expression : locals(value);
      if (next === value) return value;
      value = next;
    }
    return value;
  };
  let root = peel(expr);
  if (!(root instanceof CallExpression)) return;
  const shiftOp = /^shr<([iu])(16|32)>$/.exec(lane(root) ?? "");
  let shift: Box["shift"];
  if (shiftOp) {
    const amount = literal(root.args[1]);
    if (amount === undefined) return;
    shift = { amount: amount & (Number(shiftOp[2]) - 1), type: shiftOp[1] + shiftOp[2] };
    root = peel(root.args[0]);
  }
  if (!(root instanceof CallExpression)) return;
  const head = /^(?:add|sub)<i(16|32)>$/.exec(lane(root) ?? "");
  if (!head || (shiftOp && shiftOp[2] !== head[1])) return;
  const bits = Number(head[1]), mask = 2 ** (bits - 1);
  const normalize = (n: number) => bits === 16 ? n << 16 >> 16 : n | 0;
  const rows = new Map<string, Map<number, number>>();
  let bias = 0, budget = 160;
  const splat = (input: Expression) => {
    const expr = peel(input);
    return expr instanceof CallExpression && lane(expr) === `splat<i${bits}>` && expr.args.length === 1
      ? literal(expr.args[0]) : undefined;
  };
  function read(input: Expression, weight: number): boolean {
    const expr = peel(input);
    if (!weight || --budget < 0 || !(expr instanceof CallExpression)) return false;
    const op = lane(expr);
    if (vector(expr) === "load" && !expr.typeArguments?.length && (expr.args.length === 1 || expr.args.length === 2)) {
      const row = wordStreamName(expr.args[0]);
      const offset = expr.args.length === 1 ? 0 : literal(expr.args[1]);
      if (!row || offset === undefined || offset < 0 || offset > 64) return false;
      const taps = rows.get(row) ?? new Map<number, number>();
      if (taps.has(offset)) return false;
      taps.set(offset, weight);
      rows.set(row, taps);
      return true;
    }
    if (expr.args.length === 2) {
      const [a, b] = expr.args;
      if (op === `add<i${bits}>` || op === `sub<i${bits}>`)
        return read(a, weight) && read(b, op.startsWith("sub") ? normalize(-weight) : weight);
      if (op === `mul<i${bits}>`) {
        const right = splat(b);
        const factor = right ?? splat(a);
        if (factor !== undefined) return read(right === undefined ? b : a, normalize(Math.imul(weight, factor)));
      }
      if (op === `shl<i${bits}>`) {
        const amount = literal(b);
        if (amount !== undefined) return read(a, normalize(weight << (amount & (bits - 1))));
      }
    }
    const constant = splat(expr);
    if (constant === undefined) return false;
    bias = normalize(bias + Math.imul(weight, constant));
    return true;
  }
  if (!read(root, 1) || rows.size < 2 || rows.size > 5) return;
  const taps = [...rows.values()].map(row => [...row].sort(([a], [b]) => a - b));
  const starts = taps.map(row => row[0][0]);
  const offsets = taps[0].map(([offset]) => offset - starts[0]);
  const regular = offsets.length >= 3 && offsets.length <= 9 &&
    taps.every((row, i) => row.length === offsets.length &&
      row.every(([offset], j) => offset === starts[i] + offsets[j] && offsets[j] % (bits / 8) === 0));
  const factors = regular && factorBoxWeights(taps.map(row => row.map(([, weight]) => weight)), normalize);
  const sharedTaps = taps.reduce((count, row) => count + row.length - 1, 0);
  const groups = factors ? [{
    rows: factors.vertical.map((weight, source) => ({ source, weight })),
    horizontal: offsets.map((offset, i) => ({ offset, weight: factors.horizontal[i] })),
  }] : sharedTaps >= 2 && process.env["AS_SIMD_WORD_GROUPED_BOX"] !== "0"
    ? groupBoxRows(taps.map((row, source) => ({
      source, taps: row.map(([offset, weight]) => ({ offset: offset - starts[source], weight })),
    })), bits / 8) : undefined;
  if (!groups) return;
  return { rows: [...rows.keys()], starts, bits, bias: bias < 0 ? bias + 2 * mask : bias, shift, groups };
}

function boxBody(box: Box, helper: string, prefix: string, vectors: number): string {
  const { bits, starts, groups, bias, shift } = box;
  const row = box.rows.map((_, i) => `row${i}`);
  const word = `${prefix}.packedWord`;
  const laneAdd = (a: string, b: string) => `${word}.add<u${bits}>(${a}, ${b})`;
  function scale(value: string, weight: number): string {
    if (weight === 1) return value;
    const amount = Math.log2(weight);
    if (Number.isInteger(amount)) return `${word}.shl<u${bits}>(${value}, ${amount})`;
    if (bits === 16) return `${prefix}.broadcastProduct(${value}, ${weight}, 0)`;
    return `${prefix}.broadcastProduct32(${value}, ${weight})`;
  }
  function combine(values: readonly { value: string; weight: number }[]): string {
    const groups = new Map<number, string>();
    for (const { value, weight } of values) {
      const prior = groups.get(weight);
      groups.set(weight, prior === undefined ? value : laneAdd(prior, value));
    }
    const positive: string[] = [], negative: string[] = [];
    for (const [weight, value] of groups)
      (weight > 0 ? positive : negative).push(scale(value, Math.abs(weight)));
    const sum = (terms: string[]) => terms.length ? terms.reduce(laneAdd) : "u64(0)";
    return negative.length ? `${word}.sub<u${bits}>(${sum(positive)}, ${sum(negative)})` : sum(positive);
  }
  const halos = starts.slice();
  const streams = groups.map(({ rows, horizontal }, group) => {
    // Groups can use different tap ranges. Keep each row's real memory end
    // and carry only the packed words used by this group's next iteration.
    const halo = horizontal[horizontal.length - 1].offset;
    for (const { source } of rows) halos[source] += halo;
    const carry = Math.ceil(halo / 8);
    const columns = Array.from({ length: carry + 2 * vectors }, (_, i) => `column${group ? group + "_" : ""}${i}`);
    const sign = rows.every(row => row.weight < 0) ? -1 : 1;
    const load = (index: number, seed: boolean) => {
      const inputs = rows.map(({ source, weight }) => ({
        value: `load<u64>(${row[source]}, ${starts[source] + index * 8})`, weight: sign * weight,
      }));
      return `${seed ? "let" : "const"} ${columns[index]} = ${combine(inputs)};`;
    };
    const filter = (index: number) => combine(horizontal.map(({ offset, weight }) => {
      const first = index + (offset >> 3), distance = (offset & 7) * 8;
      return { value: distance ? `((${columns[first]} >> ${distance}) | (${columns[first + 1]} << ${64 - distance}))` : columns[first], weight };
    }));
    return {
      carry, sign, filter,
      seed: columns.slice(0, carry).map((_, i) => load(i, true)),
      prepare: columns.slice(carry).map((_, i) => load(i + carry, false)),
      advance: columns.slice(0, carry).map((name, i) => `${name} = ${columns[i + 2 * vectors]};`),
    };
  });
  function filter(index: number): string {
    let value = combine(streams.map(stream => ({ value: stream.filter(index), weight: stream.sign })));
    const replicated = BigInt(bias) * (0xffffffffffffffffn / ((1n << BigInt(bits)) - 1n));
    if (bias) value = laneAdd(value, `u64(0x${replicated.toString(16)})`);
    if (shift?.amount) value = `${word}.shr<${shift.type}>(${value}, ${shift.amount})`;
    return `store<u64>(dst, ${value}, ${index * 8});`;
  }
  const tail = Math.max(1, ...streams.map(stream => Math.ceil(stream.carry / 2)));
  const bytes = 16 * vectors;
  return `function ${helper}(dst: usize, ${row.map(name => `${name}: usize`).join(", ")}, blocks: u32): u32 {
    if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 32 || blocks >= 0x10000000) return 0;
    const span = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    if (u64(dst) + span > limit) return 0;
    ${row.map((name, i) => `const end${i} = u64(${name}) + span + ${halos[i]};
      if (end${i} > limit || (u64(dst) > u64(${name}) + ${starts[i]} && u64(dst) < end${i})) return 0;`).join("\n")}
    const done = (blocks - ${tail}) & ${-vectors};
    const stop = dst + (usize(done) << 4);
    ${streams.flatMap(stream => stream.seed).join("\n")}
    while (dst != stop) {
      ${streams.flatMap(stream => stream.prepare).join("\n")}
      ${Array.from({ length: 2 * vectors }, (_, i) => filter(i)).join("\n")}
      ${streams.flatMap(stream => stream.advance).join("\n")}
      ${[...row, "dst"].map(name => `${name} += ${bytes};`).join("\n")}
    }
    return done;
  }`;
}

export function streamWordBoxes(fn: FunctionDeclaration, prefix: string, vectors: number, vector: Method, lane: Method,
  definitions: string[], statement: (text: string) => Statement): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const count of [2, 3, 4, 5]) for (const stream of wordStreamLoops(fn, count + 1, true)) {
    if (vector(stream.call) !== "store" || stream.call.typeArguments?.length) continue;
    const box = matchBox(stream.call.args[1], stream.aliases, vector, lane);
    if (!box || box.rows.length !== count || box.rows.includes(stream.dst) ||
        !box.rows.every(row => stream.cursors.includes(row))) continue;
    const helper = prefix + "BoxStream" + definitions.length;
    definitions.push(boxBody(box, helper, prefix, vectors));
    // The remaining original blocks preserve lane scratch values and all
    // trapping or overlapping accesses the helper did not prove safe.
    result.push(wordStreamSetup(stream, box.rows, helper, statement));
  }
  return result;
}
