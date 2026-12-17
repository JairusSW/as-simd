import { booleanRecipes, logicValue, type LogicOp, type LogicRecipe } from "./boolean-recipes.js";

export const fourColumns = [0xaaaa, 0xcccc, 0xf0f0, 0xff00];
type Cost = 0 | 1 | 3;
const cache = new Map<Cost, Map<number, LogicRecipe | undefined>>();

/** Find a three-input recipe after folding a pair, or split on one input
 * and synthesize the two resulting three-input truth tables. */
export function fourInputRecipe(bits: number, selectCost: Cost): LogicRecipe | undefined {
  let recipes = cache.get(selectCost);
  if (!recipes) cache.set(selectCost, recipes = new Map());
  if (recipes.has(bits)) return recipes.get(bits);
  const table = booleanRecipes(selectCost);
  const inputs = fourColumns.map((value, index): LogicRecipe => ({ kind: "input", index, bits: value, cost: 0 }));
  const constant = (value: number): LogicRecipe => ({ kind: "constant", bits: value, cost: 0 });
  const combine = (op: LogicOp, ...args: LogicRecipe[]): LogicRecipe => ({
    kind: "operator", op, args,
    bits: logicValue(op, args[0].bits, args[1]?.bits, args[2]?.bits, 0xffff),
    cost: args.reduce<number>((sum, arg) => sum + arg.cost, op === "select" ? selectCost : 1),
  });
  function expand(recipe: LogicRecipe, operands: LogicRecipe[]): LogicRecipe {
    if (recipe.kind === "input") return operands[recipe.index];
    if (recipe.kind === "constant") return constant(recipe.bits ? 0xffff : 0);
    return combine(recipe.op, ...recipe.args.map(arg => expand(arg, operands)));
  }
  let best: LogicRecipe | undefined;
  const offer = (recipe: LogicRecipe): void => {
    if (recipe.bits === bits && (!best || recipe.cost < best.cost)) best = recipe;
  };
  const row = (value: number, at: number): number => (value >>> at) & 1;
  for (let i = 0; i < inputs.length; i++) for (let j = i + 1; j < inputs.length; j++) {
    const rest = inputs.filter((_, index) => index !== i && index !== j);
    const a = inputs[i], b = inputs[j];
    const ops = selectCost ? ["and", "andnot", "or", "xor"] as const : ["and", "or", "xor"] as const;
    const pairs = ops.map(op => combine(op, a, b));
    if (selectCost) pairs.push(combine("andnot", b, a));
    for (const pair of pairs) {
      let seen = 0, value = 0, conflict = false;
      for (let at = 0; at < 16; at++) {
        const mask = 1 << (row(pair.bits, at) | (row(rest[0].bits, at) << 1) | (row(rest[1].bits, at) << 2));
        if ((seen & mask) && Boolean(value & mask) !== Boolean(row(bits, at))) {
          conflict = true;
          break;
        }
        seen |= mask;
        if (row(bits, at)) value |= mask;
      }
      if (conflict) continue;
      const recipe = table.get(value);
      if (recipe) offer(expand(recipe, [pair, ...rest]));
    }
  }
  for (let i = 0; i < inputs.length; i++) {
    const condition = inputs[i];
    const rest = inputs.filter((_, index) => index !== i);
    let high = 0, low = 0;
    for (let at = 0; at < 16; at++) {
      const index = row(rest[0].bits, at) | (row(rest[1].bits, at) << 1) | (row(rest[2].bits, at) << 2);
      if (row(condition.bits, at)) high |= row(bits, at) << index;
      else low |= row(bits, at) << index;
    }
    const on = table.get(high), off = table.get(low);
    if (!on || !off) continue;
    const a = expand(on, rest), b = expand(off, rest);
    if (high === low) offer(a);
    else if ((high ^ low) === 255) offer(combine("xor", b, condition));
    else if (!low) offer(combine("and", a, condition));
    else if (high === 255) offer(combine("or", b, condition));
    else if (!high) offer(selectCost ? combine("andnot", b, condition) : combine("and", b, combine("not", condition)));
    else if (low === 255) offer(combine("or", a, combine("not", condition)));
    else if (selectCost) offer(combine("select", a, b, condition));
  }
  recipes.set(bits, best);
  return best;
}
