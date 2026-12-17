import b from "assemblyscript/binaryen";
import { booleanRecipes, columns, logicValue, type LogicOp, type LogicRecipe } from "./boolean-recipes.js";
import { BitInputs } from "./bit-inputs.js";
import { fourColumns, fourInputRecipe } from "./four-input-logic.js";

const binary = new Map<number, LogicOp>([
  [b.AndVec128, "and"], [b.AndNotVec128, "andnot"], [b.OrVec128, "or"], [b.XorVec128, "xor"],
]);
const wordBinary = new Map<number, LogicOp>([
  [b.AndInt32, "and"], [b.OrInt32, "or"], [b.XorInt32, "xor"],
  [b.AndInt64, "and"], [b.OrInt64, "or"], [b.XorInt64, "xor"],
]);

export type LiteralLogicMode = "disabled" | "allow" | "only";

export function isWordLogic(expr: number): boolean {
  return b.getExpressionId(expr) === b.BinaryId && wordBinary.has((b.getExpressionInfo(expr) as b.BinaryInfo).op);
}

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
  selectCost: 0 | 1 | 3, fourInputs = false,
  literalMode: LiteralLogicMode = process.env["AS_SIMD_LOGIC_LITERAL_MASKS"] === "1" ? "allow" : "disabled",
): number {
  const type = b.getExpressionType(root);
  const vector = type === b.v128;
  const inputs = new BitInputs(memory, type);
  const literals = vector && literalMode !== "disabled" ? new Map<string, number>() : undefined;
  const keys: string[] = [];
  let cost = 0;
  const patterns = fourInputs ? fourColumns : columns;
  const full = fourInputs ? 0xffff : 255;
  let budget = 32;
  let constantControl = false;

  function inputBits(key: string): number | undefined {
    const prior = keys.indexOf(key);
    if (prior >= 0) return patterns[prior];
    if (keys.length === patterns.length) return;
    return patterns[keys.push(key) - 1];
  }

  function read(expr: number): number | undefined {
    if (--budget < 0) return;
    const id = b.getExpressionId(expr);
    if (literals && (id === b.SelectId || id === b.IfId)) {
      const { condition, ifTrue, ifFalse } = b.getExpressionInfo(expr) as b.SelectInfo | b.IfInfo;
      if (b.getExpressionId(condition) !== b.ConstId || b.getExpressionType(condition) !== b.i32 || !ifFalse) return;
      constantControl = true;
      const chosen = (b.getExpressionInfo(condition) as b.ConstInfo).value !== 0;
      if (id === b.IfId) return read(chosen ? ifTrue : ifFalse);
      // WebAssembly evaluates both operands of select. Record their
      // loads and assignments even when the condition is constant.
      const first = read(ifTrue), second = read(ifFalse);
      if (first === undefined || second === undefined) return;
      return chosen ? first : second;
    }
    let op: LogicOp | undefined;
    let children: number[] = [];
    if (id === b.BinaryId) {
      const pair = b.getExpressionInfo(expr) as b.BinaryInfo;
      op = (vector ? binary : wordBinary).get(pair.op);
      children = [pair.left, pair.right];
    } else if (vector && id === b.UnaryId) {
      const unary = b.getExpressionInfo(expr) as b.UnaryInfo;
      if (unary.op === b.NotVec128) {
        op = "not";
        children = [unary.value];
      }
    } else if (vector && id === b.SIMDTernaryId) {
      const select = b.getExpressionInfo(expr) as b.SIMDTernaryInfo;
      if (select.op === b.BitselectVec128) {
        op = "select";
        children = [select.a, select.b, select.c];
      }
    }
    if (op) {
      cost += op === "select" ? selectCost : 1;
      const args: number[] = [];
      for (const child of children) {
        const value = read(child);
        if (value === undefined) return;
        args.push(value);
      }
      return logicValue(op, args[0], args[1], args[2], full);
    }
    if (id === b.ConstId && b.getExpressionType(expr) === type) {
      const constant: unknown = (b.getExpressionInfo(expr) as b.ConstInfo).value;
      if (Array.isArray(constant) && (constant[0] === 0 || constant[0] === 255) &&
          constant.every(byte => byte === constant[0])) return constant[0] ? full : 0;
      if (literals && (Array.isArray(constant) || constant instanceof Uint8Array) && constant.length === 16) {
        // Complementary literals describe the same per-bit input, with
        // opposite polarity. Neither needs a load or a temporary.
        const bytes = Array.from(constant, byte => byte & 255);
        const key = "c" + bytes.join(",");
        const opposite = "c" + bytes.map(byte => byte ^ 255).join(",");
        if (literals.has(opposite)) {
          const value = inputBits(opposite);
          return value === undefined ? undefined : full ^ value;
        }
        literals.set(key, expr);
        return inputBits(key);
      }
      if (constant === 0 || constant === 0n) return 0;
      if (constant === -1 || constant === -1n) return full;
      if (type === b.i64 && constant && typeof constant === "object" &&
          "low" in constant && "high" in constant && constant.low === constant.high) {
        if (constant.low === 0) return 0;
        if (constant.low === -1) return full;
      }
      return;
    }
    const key = inputs.read(expr);
    return key === undefined ? undefined : inputBits(key);
  }

  const bits = read(root);
  if (bits === undefined || keys.length < 3 || ((literalMode === "only" || constantControl) && !literals?.size))
    return root;
  const recipe = keys.length === 4 ? fourInputRecipe(bits, selectCost) : booleanRecipes(selectCost).get(bits & 255);
  if (!recipe || recipe.cost >= cost) return root;
  const { prefix, values } = inputs.capture(m, func);
  const word = type === b.i32 ? m.i32 : m.i64;
  const all = () => type === b.i32 ? m.i32.const(-1) : m.i64.const(-1n);
  function emit(term: LogicRecipe): number {
    if (term.kind === "input") {
      const key = keys[term.index];
      return m.copyExpression(literals?.get(key) ?? values.get(key)!);
    }
    if (term.kind === "constant") {
      if (vector) return m.v128.const(Array<number>(16).fill(term.bits ? 255 : 0));
      if (term.bits) return all();
      return type === b.i32 ? m.i32.const(0) : m.i64.const(0n);
    }
    const [a, d, mask] = term.args.map(emit);
    switch (term.op) {
      case "and": return vector ? m.v128.and(a, d) : word.and(a, d);
      case "andnot": return m.v128.andnot(a, d);
      case "or": return vector ? m.v128.or(a, d) : word.or(a, d);
      case "xor": return vector ? m.v128.xor(a, d) : word.xor(a, d);
      case "not": return vector ? m.v128.not(a) : word.xor(a, all());
      case "select": return m.v128.bitselect(a, d, mask);
    }
  }
  const result = emit(recipe);
  return prefix.length ? m.block(null, [...prefix, result], type) : result;
}
