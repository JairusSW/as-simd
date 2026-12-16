import b from "assemblyscript/binaryen";
import { booleanRecipes, columns, logicValue, type LogicOp, type LogicRecipe } from "./boolean-recipes.js";
import { VectorInputs } from "./vector-inputs.js";

const binary = new Map<number, LogicOp>([
  [b.AndVec128, "and"], [b.AndNotVec128, "andnot"], [b.OrVec128, "or"], [b.XorVec128, "xor"],
]);

export function isVectorLogic(expr: number): boolean {
  switch (b.getExpressionId(expr)) {
    case b.BinaryId: return binary.has((b.getExpressionInfo(expr) as b.BinaryInfo).op);
    case b.UnaryId: return (b.getExpressionInfo(expr) as b.UnaryInfo).op === b.NotVec128;
    case b.SIMDTernaryId: return (b.getExpressionInfo(expr) as b.SIMDTernaryInfo).op === b.BitselectVec128;
    default: return false;
  }
}

/** Resynthesize a pure Boolean tree without dropping a load or assignment
 * whose effects remain observable after simplification. */
export function synthesizeTernaryLogic(m: b.Module, func: number, root: number, memory: boolean,
  selectCost: 1 | 3): number {
  const inputs = new VectorInputs(memory);
  const keys: string[] = [];
  let cost = 0;
  let budget = 32;

  function read(expr: number): number | undefined {
    if (--budget < 0) return;
    const info = b.getExpressionInfo(expr);
    let op: LogicOp | undefined;
    let children: number[] = [];
    if (info.id === b.BinaryId) {
      const pair = info as b.BinaryInfo;
      op = binary.get(pair.op);
      children = [pair.left, pair.right];
    } else if (info.id === b.UnaryId && (info as b.UnaryInfo).op === b.NotVec128) {
      op = "not";
      children = [(info as b.UnaryInfo).value];
    } else if (info.id === b.SIMDTernaryId && (info as b.SIMDTernaryInfo).op === b.BitselectVec128) {
      const select = info as b.SIMDTernaryInfo;
      op = "select";
      children = [select.a, select.b, select.c];
    }
    if (op) {
      cost += op === "select" ? selectCost : 1;
      const args: number[] = [];
      for (const child of children) {
        const value = read(child);
        if (value === undefined) return;
        args.push(value);
      }
      return logicValue(op, args[0], args[1], args[2]);
    }
    if (info.id === b.ConstId && info.type === b.v128) {
      const bytes = (info as b.ConstInfo).value;
      if (Array.isArray(bytes) && (bytes[0] === 0 || bytes[0] === 255) && bytes.every(byte => byte === bytes[0]))
        return bytes[0];
      return;
    }
    const key = inputs.read(expr);
    if (key === undefined) return;
    const prior = keys.indexOf(key);
    if (prior < 0 && keys.length === columns.length) return;
    return columns[prior < 0 ? keys.push(key) - 1 : prior];
  }

  const bits = read(root);
  if (bits === undefined || keys.length !== 3) return root;
  const recipe = booleanRecipes(selectCost).get(bits);
  if (!recipe || recipe.cost >= cost) return root;
  const { prefix, values } = inputs.capture(m, func);
  function emit(term: LogicRecipe): number {
    if (term.kind === "input") return m.copyExpression(values.get(keys[term.index])!);
    if (term.kind === "constant") return m.v128.const(Array<number>(16).fill(term.bits));
    const [a, d, mask] = term.args.map(emit);
    switch (term.op) {
      case "and": return m.v128.and(a, d);
      case "andnot": return m.v128.andnot(a, d);
      case "or": return m.v128.or(a, d);
      case "xor": return m.v128.xor(a, d);
      case "not": return m.v128.not(a);
      case "select": return m.v128.bitselect(a, d, mask);
    }
  }
  const result = emit(recipe);
  return prefix.length ? m.block(null, [...prefix, result], b.v128) : result;
}
