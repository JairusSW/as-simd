export const columns = [0xaa, 0xcc, 0xf0];
export type LogicOp = "and" | "andnot" | "or" | "xor" | "not" | "select";
export type LogicRecipe =
  | { kind: "input"; index: number; bits: number; cost: 0 }
  | { kind: "constant"; bits: number; cost: 0 }
  | { kind: "operator"; op: LogicOp; args: LogicRecipe[]; bits: number; cost: number };

export function logicValue(op: LogicOp, a: number, b = 0, mask = 0, full = 255): number {
  switch (op) {
    case "and": return a & b;
    case "andnot": return a & (~b & full);
    case "or": return a | b;
    case "xor": return a ^ b;
    case "not": return a ^ full;
    case "select": return (a & mask) | (b & (~mask & full));
  }
}

const tables = new Map<number, ReadonlyMap<number, LogicRecipe>>();

/** Search small expression trees once per target cost model. Each byte
 * encodes the result over all eight assignments of three Boolean inputs. */
export function booleanRecipes(selectCost: 0 | 1 | 3): ReadonlyMap<number, LogicRecipe> {
  const saved = tables.get(selectCost);
  if (saved) return saved;
  const layers: LogicRecipe[][] = [[
    ...columns.map((bits, index): LogicRecipe => ({ kind: "input", index, bits, cost: 0 })),
    { kind: "constant", bits: 0, cost: 0 }, { kind: "constant", bits: 255, cost: 0 },
  ], [], [], [], []];
  const best = new Map(layers[0].map(recipe => [recipe.bits, recipe]));
  for (let cost = 1; cost < layers.length; cost++) {
    const add = (op: LogicOp, args: LogicRecipe[]): void => {
      const bits = logicValue(op, args[0].bits, args[1]?.bits, args[2]?.bits);
      if (best.has(bits)) return;
      const recipe: LogicRecipe = { kind: "operator", op, args, bits, cost };
      best.set(bits, recipe);
      layers[cost].push(recipe);
    };
    for (const a of layers[cost - 1]) add("not", [a]);
    for (let x = 0; x < cost; x++) {
      const y = cost - 1 - x;
      // Packed integers express and-not as separate complement and AND.
      for (const a of layers[x]) for (const b of layers[y]) {
        add("and", [a, b]);
        if (selectCost) add("andnot", [a, b]);
        add("or", [a, b]);
        add("xor", [a, b]);
      }
    }
    if (!selectCost) continue;
    const operands = cost - selectCost;
    for (let x = 0; x <= operands; x++) for (let y = 0; x + y <= operands; y++) {
      for (const a of layers[x]) for (const b of layers[y]) for (const mask of layers[operands - x - y])
        add("select", [a, b, mask]);
    }
  }
  tables.set(selectCost, best);
  return best;
}
