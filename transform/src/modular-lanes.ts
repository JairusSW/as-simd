import b from "assemblyscript/binaryen";
import { immutableConstantInput } from "./integer-splat.js";
import { LocalValues, isLocalGet } from "./local-values.js";
import { ExpressionRewriter } from "./visitor.js";

type LocalFacts = () => LocalValues;

const layouts = [
  { width: 8, add: b.AddVecI8x16, sub: b.SubVecI8x16, shift: b.ShlVecI8x16, splat: b.SplatVecI8x16, mul: undefined },
  { width: 16, add: b.AddVecI16x8, sub: b.SubVecI16x8, shift: b.ShlVecI16x8, splat: b.SplatVecI16x8, mul: b.MulVecI16x8 },
  { width: 32, add: b.AddVecI32x4, sub: b.SubVecI32x4, shift: b.ShlVecI32x4, splat: b.SplatVecI32x4, mul: b.MulVecI32x4 },
  { width: 64, add: b.AddVecI64x2, sub: b.SubVecI64x2, shift: b.ShlVecI64x2, splat: b.SplatVecI64x2, mul: b.MulVecI64x2 },
] as const;
type Layout = typeof layouts[number];
const raw = b as unknown as {
  _BinaryenExpressionGetSideEffects(expr: number, module: number): number;
  _BinaryenStoreSetValue(store: number, value: number): void;
  SideEffects: { ReadsLocal: number; ReadsGlobal: number; WritesLocal: number };
};

function literalBits(m: b.Module, expr: number, lane: Layout, facts?: LocalFacts): bigint[] | undefined {
  const ref = immutableConstantInput(m, isLocalGet(expr) && facts ? facts().constant(expr) : expr);
  const id = b.getExpressionId(ref);
  if (id === b.ConstId) {
    const { value } = b.getExpressionInfo(ref) as b.ConstInfo;
    if (!Array.isArray(value)) return;
    const bytes = lane.width / 8;
    return Array.from({ length: 16 / bytes }, (_, index) => {
      let bits = 0n;
      for (let j = bytes - 1; j >= 0; j--) bits = (bits << 8n) | BigInt(value[index * bytes + j] & 255);
      return bits;
    });
  }
  if (id !== b.UnaryId) return;
  const { op, value } = b.getExpressionInfo(ref) as b.UnaryInfo;
  if (op !== lane.splat) return;
  const scalar = immutableConstantInput(m, isLocalGet(value) && facts ? facts().constant(value) : value);
  if (b.getExpressionId(scalar) !== b.ConstId) return;
  const { value: bits } = b.getExpressionInfo(scalar) as b.ConstInfo;
  if (typeof bits === "number" || typeof bits === "bigint")
    return Array<bigint>(128 / lane.width).fill(BigInt.asUintN(lane.width, BigInt(bits)));
  return undefined;
}

function binary(expr: number): b.BinaryInfo | undefined {
  return b.getExpressionId(expr) === b.BinaryId ? b.getExpressionInfo(expr) as b.BinaryInfo : undefined;
}

function knownZero(m: b.Module, expr: number, lane: Layout, bits: bigint, facts?: LocalFacts, depth = 8): boolean {
  if (!bits) return true;
  if (depth <= 0) return false;
  const values = literalBits(m, expr, lane, facts);
  if (values) return values.every(value => !(value & bits));
  if (b.getExpressionId(expr) === b.SIMDShiftId) {
    const { op, vec, shift } = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
    if (op !== lane.shift || b.getExpressionId(shift) !== b.ConstId) return false;
    const { value } = b.getExpressionInfo(shift) as b.ConstInfo;
    return typeof value === "number" && knownZero(m, vec, lane, bits >> BigInt(value & (lane.width - 1)), facts, depth - 1);
  }
  const pair = binary(expr);
  if (!pair) return false;
  const { op, left, right } = pair;
  // Addition, subtraction and multiplication pass carries up, never down.
  // Their caller supplies a contiguous low-bit mask for this proof.
  const lowBits = (bits & (bits + 1n)) === 0n;
  if (op === b.AndVec128 || op === lane.mul && lowBits)
    return knownZero(m, left, lane, bits, facts, depth - 1) || knownZero(m, right, lane, bits, facts, depth - 1);
  if (op === b.OrVec128 || op === b.XorVec128 || lowBits && (op === lane.add || op === lane.sub))
    return knownZero(m, left, lane, bits, facts, depth - 1) && knownZero(m, right, lane, bits, facts, depth - 1);
  return false;
}

function lastTee(m: b.Module, expr: number, index: number, depth = 4): number {
  if (depth <= 0) return 0;
  const id = b.getExpressionId(expr);
  if (id === b.LocalSetId) {
    const tee = b.getExpressionInfo(expr) as b.LocalSetInfo;
    return tee.isTee && tee.index === index ? tee.value : 0;
  }
  const pair = binary(expr);
  if (!pair) return 0;
  const after = lastTee(m, pair.right, index, depth - 1);
  if (after) return after;
  if (raw._BinaryenExpressionGetSideEffects(pair.right, m.ptr) & raw.SideEffects.WritesLocal) return 0;
  return lastTee(m, pair.left, index, depth - 1);
}

/** A lane add/subtract by a multiple of 2^k cannot affect any of the
 * lowest k bits. Keep the mask and the original effects of the visible input. */
export function foldModularLanes(m: b.Module, expr: number, prior?: b.LocalSetInfo, facts?: LocalFacts): number {
  const n = binary(expr);
  if (n?.op !== b.AndVec128) return expr;
  for (const [arithmetic, mask] of [[n.left, n.right], [n.right, n.left]]) {
    const value = binary(arithmetic);
    if (!value) continue;
    const lane = layouts.find(lanes => lanes.add === value.op || lanes.sub === value.op);
    if (!lane) continue;
    const constants = literalBits(m, mask, lane, facts);
    if (!constants) continue;
    const combined = constants.reduce((result, bits) => result | bits, 0n);
    if (!combined) continue;
    // A shared bound across lanes keeps the proof independent of the mask's
    // layout. An offset must have no bits up through the highest selected bit.
    const lowBits = (1n << BigInt(combined.toString(2).length)) - 1n;
    const { ReadsLocal, ReadsGlobal } = raw.SideEffects;
    const removable = (keep: number, discard: number, follows: boolean): boolean => {
      if (raw._BinaryenExpressionGetSideEffects(discard, m.ptr) & ~(ReadsLocal | ReadsGlobal)) return false;
      if (knownZero(m, discard, lane, lowBits, facts)) return true;
      if (!follows || b.getExpressionId(discard) !== b.LocalGetId) return false;
      const { index } = b.getExpressionInfo(discard) as b.LocalGetInfo;
      const write = lastTee(m, keep, index);
      if (write) return knownZero(m, write, lane, lowBits, facts);
      return prior?.index === index &&
        !(raw._BinaryenExpressionGetSideEffects(keep, m.ptr) & raw.SideEffects.WritesLocal) &&
        knownZero(m, prior.value, lane, lowBits, facts);
    };
    if (removable(value.left, value.right, true)) return m.v128.and(value.left, mask);
    if (value.op === lane.add && removable(value.right, value.left, false)) return m.v128.and(value.right, mask);
  }
  return expr;
}

/** A preceding assignment also supplies the fact when the store address
 * and the retained operand cannot overwrite that local. */
export function foldModularStores(m: b.Module, block: number, facts?: LocalFacts): number {
  const { children } = b.getExpressionInfo(block) as b.BlockInfo;
  let rewrites = 0;
  for (let i = 1; i < children.length; i++) {
    const previous = children[i - 1];
    const store = children[i];
    if (b.getExpressionId(previous) !== b.LocalSetId || b.getExpressionId(store) !== b.StoreId) continue;
    const set = b.getExpressionInfo(previous) as b.LocalSetInfo;
    if (set.isTee || b.getExpressionType(set.value) !== b.v128) continue;
    const { ptr, value } = b.getExpressionInfo(store) as b.StoreInfo;
    if (b.getExpressionType(value) !== b.v128 ||
        raw._BinaryenExpressionGetSideEffects(ptr, m.ptr) & raw.SideEffects.WritesLocal) continue;
    const lowered = foldModularLanes(m, value, set, facts);
    if (lowered !== value) {
      raw._BinaryenStoreSetValue(store, lowered);
      rewrites++;
    }
  }
  return rewrites;
}

export class ModularLanes extends ExpressionRewriter {
  rewrites = 0;
  private locals?: LocalValues;
  private readonly facts = () => this.locals ??= new LocalValues(this.module, this.currentFunction);

  runFunction(func: number): void {
    this.locals = undefined;
    super.runFunction(func);
  }

  protected rewrite(expr: number): number {
    const id = b.getExpressionId(expr);
    if (id === b.BlockId) this.rewrites += foldModularStores(this.module, expr, this.facts);
    if (id !== b.BinaryId) return expr;
    const result = foldModularLanes(this.module, expr, undefined, this.facts);
    if (result !== expr) this.rewrites++;
    return result;
  }
}
