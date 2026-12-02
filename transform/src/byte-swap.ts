import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";

function binary(expr: number, op: number): b.BinaryInfo | undefined {
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  return n.id === b.BinaryId && n.op === op ? n : undefined;
}
function get(expr: number, index: number): boolean {
  const n = b.getExpressionInfo(expr) as b.LocalGetInfo;
  return n.id === b.LocalGetId && n.index === index;
}
function maskBytes(expr: number): number[] | undefined {
  const n = b.getExpressionInfo(expr);
  if (n.id === b.ConstId && n.type === b.v128)
    return (n as b.ConstInfo).value as number[];
  if (n.id !== b.UnaryId || (n as b.UnaryInfo).op !== b.SplatVecI64x2) return;
  const mask = integerConstantValue((n as b.UnaryInfo).value, 64);
  if (mask === null) return;
  return Array.from({ length: 16 }, (_, i) =>
    Number((mask >> BigInt((i & 7) * 8)) & 255n),
  );
}

// delta = (x ^ (x >> k)) & mask; x ^ (delta ^ (delta << k)).
// Whole, nonoverlapping byte exchanges in each i64 lane form one fixed shuffle.
export function shuffleByteSwap(m: b.Module, expr: number): number {
  const block = b.getExpressionInfo(expr) as b.BlockInfo;
  if (block.type !== b.v128 || block.children.length !== 2) return 0;
  const [save, result] = block.children;
  const delta = b.getExpressionInfo(save) as b.LocalSetInfo;
  if (delta.id !== b.LocalSetId) return 0;
  const masked = binary(delta.value, b.AndVec128);
  const outer = binary(result, b.XorVec128);
  if (!masked || !outer) return 0;
  const diff = binary(masked.left, b.XorVec128);
  const both = binary(outer.right, b.XorVec128);
  if (!diff || !both || !get(both.left, delta.index)) return 0;
  const x = b.getExpressionInfo(diff.left) as b.LocalGetInfo;
  if (
    (x.id !== b.LocalGetId && x.id !== b.LocalSetId) ||
    x.index === delta.index ||
    !get(outer.left, x.index)
  )
    return 0;
  const down = b.getExpressionInfo(diff.right) as b.SIMDShiftInfo;
  const up = b.getExpressionInfo(both.right) as b.SIMDShiftInfo;
  if (
    down.id !== b.SIMDShiftId ||
    down.op !== b.ShrUVecI64x2 ||
    !get(down.vec, x.index) ||
    up.id !== b.SIMDShiftId ||
    up.op !== b.ShlVecI64x2 ||
    !get(up.vec, delta.index)
  )
    return 0;
  const k = b.getExpressionInfo(down.shift) as b.LocalSetInfo;
  let distance: bigint | null;
  if (k.id === b.LocalSetId && get(up.shift, k.index)) {
    distance = integerConstantValue(k.value, 32);
  } else {
    distance = integerConstantValue(down.shift, 32);
    if (integerConstantValue(up.shift, 32) !== distance) return 0;
  }
  if (distance === null) return 0;
  const shift = Number(distance & 63n);
  if (!shift || shift % 8) return 0;
  const mask = maskBytes(masked.right);
  if (!mask) return 0;
  const indices = Array.from({ length: 16 }, (_, i) => i);
  for (let i = 0; i < 16; i++) {
    if (!mask[i]) continue;
    const partner = i + (shift >>> 3);
    if (mask[i] !== 255 || i >>> 3 !== partner >>> 3 || mask[partner]) return 0;
    indices[i] = partner;
    indices[partner] = i;
  }
  // Keep the original definition for downstream reads of the delta, input or
  // distance. Ordinary dead-code elimination drops each unused definition.
  const raw = b as unknown as {
    _BinaryenBlockSetChildAt(e: number, i: number, v: number): void;
  };
  raw._BinaryenBlockSetChildAt(
    expr,
    1,
    m.i8x16.shuffle(
      m.local.get(x.index, b.v128),
      m.local.get(x.index, b.v128),
      indices,
    ),
  );
  return expr;
}
