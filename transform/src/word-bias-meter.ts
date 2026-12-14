import {
  BinaryExpression, CallExpression, CommonFlags, Expression, ExpressionStatement, IdentifierExpression,
  IntegerLiteralExpression, Statement, Token, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { laneValue } from "./saturated-bias.js";
import { simpleType } from "./source-tree.js";
import { wordCall, wordFor } from "./word-map-fusion.js";
import { wordBiasLiteral } from "./word-saturated-threshold.js";

const name = (expr: Expression) => expr instanceof IdentifierExpression ? expr.text : undefined;

type Bias = { bits: 8 | 16; signed: boolean; dst: string; blocks: string };
type Ordered = { type: string; equal: boolean; bound: number; invert: boolean; source: boolean };
export type WordBiasMeter = { total: string; predicate: Ordered | { constant: boolean } };
export type WordBiasMeterMode = "source" | "output" | "arm64-wago";

export function biasMeter(seed: Statement | undefined, loop: Statement | undefined, bias: Bias,
  offsets: readonly number[], method: (call: CallExpression) => string | undefined,
  address: (expr: Expression, index: string) => string | undefined, mode: WordBiasMeterMode): WordBiasMeter | undefined {
  const total = seed instanceof VariableStatement && seed.declarations.length === 1 ? seed.declarations[0] : undefined;
  if (!total || !(total.flags & CommonFlags.Let) || !simpleType(total.type ?? undefined, "u32") ||
      !(total.initializer instanceof IntegerLiteralExpression)) return;
  const form = loop && wordFor(loop, true);
  if (!form || form.blocks !== bias.blocks || form.statements.length !== 1 || total.name.text === form.i) return;
  const statement = form.statements[0];
  const update = statement instanceof ExpressionStatement ? statement.expression : undefined;
  if (!(update instanceof BinaryExpression) || update.operator !== Token.Plus_Equals ||
      name(update.left) !== total.name.text) return;
  const population = update.right;
  if (!(population instanceof CallExpression) || name(population.expression) !== "popcnt" ||
      population.args.length !== 1 || population.typeArguments?.length) return;
  const ns = bias.bits === 8 ? "i8x16" : "i16x8";
  const mask = wordCall(population.args[0], ns, "bitmask", 1);
  const compare = mask?.args[0];
  if (!(compare instanceof CallExpression) || compare.args.length !== 2) return;
  const operation = /^(gt|ge|lt|le|eq|ne)<([iu])(8|16)>$/.exec(method(compare) ?? "");
  if (!operation || Number(operation[3]) !== bias.bits) return;
  const op = operation[1];
  const right = wordBiasLiteral(compare.args[1], bias.bits, method);
  const bound = right ?? wordBiasLiteral(compare.args[0], bias.bits, method);
  if (bound === undefined) return;
  const load = wordCall(compare.args[right === undefined ? 1 : 0], "v128", "load", 1);
  if (!load || address(load.args[0], form.i) !== bias.dst) return;

  const equal = op === "eq" || op === "ne";
  const signed = equal ? bias.signed : operation[2] === "i";
  const value = laneValue(bias.bits, signed, bound);
  const above = (op === "gt" || op === "le") !== (right === undefined);
  const invert = equal ? op === "ne" : (op === "lt" || op === "le") !== (right === undefined);
  const type = (signed ? "i" : "u") + bias.bits;
  const output = { type, equal, bound: equal || above ? value : value - 1, invert, source: false };
  const half = 2 ** (bias.bits - 1);
  const lo = signed ? -half : 0, hi = lo + 2 * half - 1;
  let predicate: WordBiasMeter["predicate"] = output;
  if (mode !== "output" && signed === bias.signed) {
    // Find the input at each edge of the rendered predicate. Clipped
    // translations are monotone, including equality at a clipping rail.
    const stages = offsets.slice().reverse();
    const search = (target: number) => {
      let left = lo, right = hi + 1;
      while (left < right) {
        const mid = left + ((right - left) >> 1);
        const render = stages.reduce((sample, delta) => Math.min(hi, Math.max(lo, sample + delta)), mid);
        if (render >= target) right = mid;
        else left = mid + 1;
      }
      return left;
    };
    const edge = search(above || equal ? value + 1 : value);
    // The Wago schedule for a high-half brightening cutoff tests the
    // rendered word to match the measured faster loop.
    if (mode === "arm64-wago" && bias.bits === 8 && !signed && !equal && !invert &&
        output.bound >= half && edge > half && edge <= hi && offsets.every(offset => offset >= 0))
      return { total: total.name.text, predicate: output };
    if (equal) {
      const first = search(value);
      if (first === edge) predicate = { constant: invert };
      else if (first === lo && edge === hi + 1) predicate = { constant: !invert };
      else if (first === lo) predicate = { ...output, equal: false, bound: edge - 1, invert: !invert, source: true };
      else if (edge === hi + 1) predicate = { ...output, equal: false, bound: first - 1, source: true };
      else if (edge - first === 1) predicate = { ...output, bound: first, source: true };
    } else if (edge === lo || edge === hi + 1) {
      predicate = { constant: (edge === lo) !== invert };
    } else predicate = { ...output, bound: edge - 1, source: true };
  } else if (!equal && output.bound < lo) predicate = { constant: !invert };
  return { total: total.name.text, predicate };
}
