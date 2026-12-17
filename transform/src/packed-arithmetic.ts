import b from "assemblyscript/binaryen";

import { integerSplat } from "./integer-splat.js";
import { crossSignSaturation } from "./packed-saturation.js";
import { crossSignSaturationEnabled, simdTarget } from "./target.js";

/** Combine disjoint, masked additions that pack two fields in a lane. */
export function fusePackedTags(m: b.Module, expr: number): number {
  const union = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (union.op !== b.OrVec128) return expr;
  const shift = b.getExpressionInfo(union.right) as b.SIMDShiftInfo;
  if (shift.id !== b.SIMDShiftId || shift.op !== b.ShlVecI32x4) return expr;
  const amount = b.getExpressionInfo(shift.shift) as b.ConstInfo;
  if (amount.id !== b.ConstId || typeof amount.value !== "number" ||
      amount.value < 1 || amount.value >= 32) return expr;
  const place = amount.value;
  function field(expr: number) {
    const add = b.getExpressionInfo(expr) as b.BinaryInfo;
    if (add.id !== b.BinaryId || add.op !== b.AddVecI32x4) return undefined;
    const tag = integerSplat(m, add.right, 32);
    if (tag === undefined) return undefined;
    const mask = b.getExpressionInfo(add.left) as b.BinaryInfo;
    if (mask.id !== b.BinaryId || mask.op !== b.AndVec128) return undefined;
    const bits = integerSplat(m, mask.right, 32);
    if (bits === undefined || (bits & tag)) return undefined;
    return { payload: mask.left, masked: add.left, bits, tag };
  }
  const low = field(union.left);
  const high = field(shift.vec);
  if (!low || !high) return expr;
  const upperMask = high.bits << place;
  const tags = low.tag | (high.tag << place);
  if ((low.bits & upperMask) || ((low.bits | upperMask) & tags)) return expr;
  const shiftedPayload = m.v128.and(m.i32x4.shl(high.payload, shift.shift),
    m.i32x4.splat(m.i32.const(upperMask)));
  return m.v128.or(m.v128.or(low.masked, shiftedPayload),
    m.i32x4.splat(m.i32.const(tags)));
}

function local(expr: number): number {
  const info = b.getExpressionInfo(expr) as b.LocalSetInfo;
  if (info.id === b.LocalGetId || (info.id === b.LocalSetId && info.isTee))
    return info.index;
  return -1;
}

export function preservesLocal(expr: number, index: number): boolean {
  const n = b.getExpressionInfo(expr);
  switch (n.id) {
    case b.LocalGetId:
    case b.ConstId:
      return true;
    case b.LoadId:
    case b.SIMDLoadId:
      return preservesLocal((n as b.LoadInfo).ptr, index);
    case b.UnaryId:
      return preservesLocal((n as b.UnaryInfo).value, index);
    case b.LocalSetId: {
      const set = n as b.LocalSetInfo;
      return set.index !== index && preservesLocal(set.value, index);
    }
    case b.SIMDShuffleId:
    case b.BinaryId: {
      const { left, right } = n as b.BinaryInfo;
      return preservesLocal(left, index) && preservesLocal(right, index);
    }
    default:
      return false;
  }
}

export type BoxAverageInputs = { bytes: 1 | 2; inputs: readonly number[] };

/** Blend toward a sample only when it is above or below the original. */
export function fuseMaskedAverage(m: b.Module, expr: number, allowHalfwords = true): number {
  const select = b.getExpressionInfo(expr) as b.SIMDTernaryInfo;
  if (select.op !== b.BitselectVec128) return expr;
  const condition = b.getExpressionInfo(select.c) as b.BinaryInfo;
  if (condition.id !== b.BinaryId) return expr;
  const bytes = [b.LtUVecI8x16, b.LeUVecI8x16, b.GtUVecI8x16, b.GeUVecI8x16].includes(condition.op);
  if (!bytes && (!allowHalfwords ||
      ![b.LtUVecI16x8, b.LeUVecI16x8, b.GtUVecI16x8, b.GeUVecI16x8].includes(condition.op))) return expr;
  const averageOp = bytes ? b.AvgrUVecI8x16 : b.AvgrUVecI16x8;
  const first = b.getExpressionInfo(select.a) as b.BinaryInfo;
  const averageFirst = first.id === b.BinaryId && first.op === averageOp;
  const average = averageFirst ? first : b.getExpressionInfo(select.b) as b.BinaryInfo;
  const identity = averageFirst ? select.b : select.a;
  if (b.getExpressionId(identity) !== b.LocalGetId || average.id !== b.BinaryId || average.op !== averageOp ||
      !sameInputs(average.left, average.right, condition.left, condition.right, true)) return expr;
  // When the identity arm comes first, it must read the same value before
  // and after the average's operands are evaluated.
  if (!averageFirst && (b.getExpressionId(average.left) !== b.LocalGetId ||
      b.getExpressionId(average.right) !== b.LocalGetId)) return expr;
  const identityOnLeft = local(identity) === local(condition.left);
  if (!identityOnLeft && local(identity) !== local(condition.right)) return expr;
  const less = [b.LtUVecI8x16, b.LeUVecI8x16, b.LtUVecI16x8, b.LeUVecI16x8].includes(condition.op);
  const maximum = (identityOnLeft === less) === averageFirst;
  const lane = bytes ? m.i8x16 : m.i16x8;
  const bound = maximum ? lane.max_u(average.left, average.right) : lane.min_u(average.left, average.right);
  // At equality either mask value gives the identity; no parity correction is needed.
  return lane.avgr_u(bound, identity);
}

// A saturated narrowing after widening arithmetic can often be performed at
// the original lane width. The low and high halves must read the same inputs.
export function fusePackedArithmetic(m: b.Module, expr: number, func = 0, speedBuild = false,
  boxInputs?: Map<number, BoxAverageInputs>): number {
  const sub = b.getExpressionInfo(expr) as b.BinaryInfo;
  const bytesOut =
    sub.op === b.NarrowUVecI16x8ToVecI8x16 ||
    sub.op === b.NarrowSVecI16x8ToVecI8x16;
  if (
    bytesOut ||
    sub.op === b.NarrowUVecI32x4ToVecI16x8 ||
    sub.op === b.NarrowSVecI32x4ToVecI16x8
  ) {
    const signed =
      sub.op === b.NarrowSVecI16x8ToVecI8x16 ||
      sub.op === b.NarrowSVecI32x4ToVecI16x8;
    const lane = bytesOut ? m.i8x16 : m.i16x8;
    const lo = b.getExpressionInfo(sub.left) as b.BinaryInfo | b.UnaryInfo;
    if (lo.id === b.BinaryId) {
      const add = lo.op === (bytesOut ? b.AddVecI16x8 : b.AddVecI32x4);
      if (!add && lo.op !== (bytesOut ? b.SubVecI16x8 : b.SubVecI32x4))
        return expr;
      const hi = b.getExpressionInfo(sub.right) as b.BinaryInfo;
      if (hi.id !== b.BinaryId || hi.op !== lo.op) return expr;
      const lowPair = lo as b.BinaryInfo;
      const low = extendedInputs(lowPair, bytesOut, signed, false);
      const high = extendedInputs(hi, bytesOut, signed, true);
      if (!low || !high || !sameInputs(...low, ...high, add)) {
        if (!speedBuild || !crossSignSaturationEnabled(true)) return expr;
        const a = signedExtension(lowPair.left, bytesOut, false), c = signedExtension(lowPair.right, bytesOut, false);
        const x = signedExtension(hi.left, bytesOut, true), y = signedExtension(hi.right, bytesOut, true);
        if (!a || !c || !x || !y) return expr;
        const aligned = a.signed === x.signed && c.signed === y.signed &&
          sameInputs(a.value, c.value, x.value, y.value, false);
        const crossed = add && a.signed === y.signed && c.signed === x.signed &&
          sameInputs(a.value, c.value, y.value, x.value, false);
        if (!aligned && !crossed) return expr;
        return crossSignSaturation({
          splat: value => lane.splat(m.i32.const(value)), xor: m.v128.xor,
          addSigned: lane.add_saturate_s,
          addUnsigned: lane.add_saturate_u, subUnsigned: lane.sub_saturate_u, subSigned: lane.sub_saturate_s,
          minUnsigned: lane.min_u, maxSigned: lane.max_s,
        }, bytesOut ? 8 : 16, add, signed, a.value, a.signed, c.value, c.signed,
        process.env["AS_SIMD_CROSS_SIGN_UNSIGNED_CLAMP"] === "1") ?? expr;
      }
      if (add)
        return signed
          ? lane.add_saturate_s(...low)
          : lane.add_saturate_u(...low);
      return signed ? lane.sub_saturate_s(...low) : lane.sub_saturate_u(...low);
    }
    if (signed && !bytesOut && process.env["AS_SIMD_Q15"] !== "0") {
      const low = roundedProduct(m, sub.left, false);
      const high = low && roundedProduct(m, sub.right, true, low.biasLocal);
      if (low && high && (sameInputs(...low.inputs, ...high.inputs, true) ||
          repeatedSquare(low.inputs, high.inputs))) {
        const [a, bInput] = low.inputs;
        if (!low.biasTee) return m.i16x8.q15mulr_sat_s(a, bInput);
        if (low.biasLocal === local(a) || low.biasLocal === local(bInput)) return expr;
        // The low product evaluated both inputs before assigning its bias.
        // Keep that assignment visible to any later code in the function.
        const right = m.block(null, [m.drop(bInput), m.drop(low.biasTee),
          m.local.get(local(bInput), b.v128)], b.v128);
        return m.i16x8.q15mulr_sat_s(a, right);
      }
    }
    const weighted = weightedAverageMode(speedBuild);
    if (weighted) {
      const low = weightedHalf(m, sub.left, bytesOut, signed, false);
      const high = low && (weighted === "all" || low.bias === 2) &&
        weightedHalf(m, sub.right, bytesOut, signed, true);
      if (low && high && low.bias === high.bias && sameInputs(...low.inputs, ...high.inputs, false)) {
        // Two averages represent all four biases. The inner ceiling adds
        // one to the wide sum; the outer ceiling adds two. XOR biases both
        // adjust the signed range and select floor vs. ceiling.
        const [a, c] = low.inputs;
        const saved = m.local.get(local(a), b.v128);
        return packedQuarterAverage(m, bytesOut ? 8 : 16, signed, low.bias, a, saved, c);
      }
    }
    let floorDefault = false;
    if (signed) {
      const setting = process.env["AS_SIMD_SIGNED_AVERAGE"];
      const engine = process.env["AS_SIMD_ENGINE"];
      const target = simdTarget();
      const javascript = engine === "v8" || engine === "jsc";
      floorDefault = target === "arm64" && (javascript || engine === "wago");
      const tuned = floorDefault || (target === "x64" && javascript);
      if (!(setting === "1" || (setting === undefined && tuned))) return expr;
    }
    if (!signed && lo.id === b.UnaryId && lo.op === (bytesOut ? b.AbsVecI16x8 : b.AbsVecI32x4)) {
      const hi = b.getExpressionInfo(sub.right) as b.UnaryInfo;
      if (hi.id !== b.UnaryId || hi.op !== lo.op) return expr;
      const a = b.getExpressionInfo((lo as b.UnaryInfo).value) as b.BinaryInfo;
      const c = b.getExpressionInfo(hi.value) as b.BinaryInfo;
      if (a.id !== b.BinaryId || c.id !== b.BinaryId ||
          a.op !== (bytesOut ? b.SubVecI16x8 : b.SubVecI32x4) || c.op !== a.op) return expr;
      for (const signedInput of [false, true]) {
        const low = extendedInputs(a, bytesOut, signedInput, false);
        const high = extendedInputs(c, bytesOut, signedInput, true);
        if (low && high && sameInputs(...low, ...high, true)) {
          // max - min fits the original unsigned lane, even for signed samples.
          const max = signedInput ? lane.max_s(...low) : lane.max_u(...low);
          const min = signedInput ? lane.min_s(...high) : lane.min_u(...high);
          return lane.sub(max, min);
        }
      }
      return expr;
    }
    if (!signed && func) {
      const average = fuseBoxAverage(m, func, sub, bytesOut, boxInputs);
      if (average) return average;
    }
    const low = widenedHalf(m, sub.left, bytesOut, signed, false);
    if (!low) return expr;
    if (!low.up && (process.env["AS_SIMD_WIDENED_FLOOR_AVERAGE"] ?? (floorDefault ? "1" : "0")) !== "1") return expr;
    const high = widenedHalf(m, sub.right, bytesOut, signed, true);
    if (!high || low.up !== high.up || !sameInputs(...low.inputs, ...high.inputs, true)) return expr;
    if (!signed && low.up) return lane.avgr_u(...low.inputs);
    const bits = bytesOut ? 8 : 16;
    const sign = signed ? 1 << (bits - 1) : 0;
    // Complementing both inputs reverses the rounding direction. Fold it
    // into the same XOR that moves signed lanes into the unsigned range.
    const mask = sign ^ (low.up ? 0 : (1 << bits) - 1);
    const bias = () => lane.splat(m.i32.const(mask));
    const average = lane.avgr_u(m.v128.xor(low.inputs[0], bias()), m.v128.xor(low.inputs[1], bias()));
    return m.v128.xor(average, bias());
  }
  // ceil((a+b)/2) = (a|b) - ((a^b) >> 1), without widening either lane.
  const bytes = sub.op === b.SubVecI8x16;
  if (!bytes && sub.op !== b.SubVecI16x8) return expr;
  const union = b.getExpressionInfo(sub.left) as b.BinaryInfo;
  const shift = b.getExpressionInfo(sub.right) as b.SIMDShiftInfo;
  if (
    union.id !== b.BinaryId ||
    union.op !== b.OrVec128 ||
    shift.id !== b.SIMDShiftId ||
    shift.op !== (bytes ? b.ShrUVecI8x16 : b.ShrUVecI16x8)
  )
    return expr;
  const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
  const diff = b.getExpressionInfo(shift.vec) as b.BinaryInfo;
  if (
    count.id !== b.ConstId ||
    count.value !== 1 ||
    diff.id !== b.BinaryId ||
    diff.op !== b.XorVec128
  )
    return expr;
  return sameInputs(union.left, union.right, diff.left, diff.right, true)
    ? (bytes ? m.i8x16 : m.i16x8).avgr_u(union.left, union.right)
    : expr;
}

/** Match a rounded mean of four widened unsigned lanes. */
function fuseBoxAverage(m: b.Module, func: number, narrow: b.BinaryInfo, bytes: boolean,
  boxInputs?: Map<number, BoxAverageInputs>): number {
  const add = bytes ? b.AddVecI16x8 : b.AddVecI32x4;
  const shift = bytes ? b.ShrUVecI16x8 : b.ShrUVecI32x4;
  const width = bytes ? 16 : 32;
  const evaluation: number[] = [];
  let biasLocal = -1;
  function inputs(expr: number, high: boolean): number[] | undefined {
    const round = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
    if (round.id !== b.SIMDShiftId || round.op !== shift) return;
    const count = b.getExpressionInfo(round.shift) as b.ConstInfo;
    if (count.id !== b.ConstId || count.value !== 2) return;
    const extend = bytes
      ? high ? b.ExtendHighUVecI8x16ToVecI16x8 : b.ExtendLowUVecI8x16ToVecI16x8
      : high ? b.ExtendHighUVecI16x8ToVecI32x4 : b.ExtendLowUVecI16x8ToVecI32x4;
    const leaves: number[] = [];
    let bias = false, budget = 9;
    function collect(value: number): boolean {
      if (--budget < 0) return false;
      const n = b.getExpressionInfo(value);
      const pair = n as b.BinaryInfo;
      if (pair.id === b.BinaryId && pair.op === add) {
        return collect(pair.left) && collect(pair.right);
      }
      const unary = n as b.UnaryInfo;
      if (unary.id === b.UnaryId && unary.op === extend) {
        const input = unary.value;
        leaves.push(input);
        if (!high) evaluation.push(input);
        return true;
      }
      if (bias) return false;
      const binding = n as b.LocalSetInfo;
      if (!high && binding.id === b.LocalSetId && binding.isTee &&
          integerSplat(m, binding.value, width) === 2) {
        biasLocal = binding.index;
        evaluation.push(value);
      } else if (!(high && n.id === b.LocalGetId && local(value) === biasLocal) &&
          integerSplat(m, value, width) !== 2) {
        return false;
      }
      bias = true;
      return true;
    }
    if (collect(round.vec) && bias && leaves.length === 4) return leaves;
    return undefined;
  }
  const low = inputs(narrow.left, false), high = low && inputs(narrow.right, true);
  if (!low || !high || high.some(x => b.getExpressionId(x) !== b.LocalGetId)) return 0;
  const slots = low.map(local);
  if (slots.some(x => x < 0) || new Set(slots).size !== 4 ||
      slots.includes(biasLocal) || high.some(x => !slots.includes(local(x))) ||
      new Set(high.map(local)).size !== 4) return 0;
  if (evaluation.some((value, i) => evaluation.slice(i + 1).some(x => !preservesLocal(x, local(value))))) return 0;

  const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
  const left = raw._BinaryenFunctionAddVar(func, b.v128);
  const right = raw._BinaryenFunctionAddVar(func, b.v128);
  const lane = bytes ? m.i8x16 : m.i16x8;
  const get = (slot: number) => m.local.get(slot, b.v128);
  const [a, bInput, c, d] = slots;
  const first = m.local.tee(left, lane.avgr_u(get(a), get(bInput)), b.v128);
  const second = m.local.tee(right, lane.avgr_u(get(c), get(d)), b.v128);
  const average = lane.avgr_u(first, second);
  const innerOdd = m.v128.or(m.v128.xor(get(a), get(bInput)), m.v128.xor(get(c), get(d)));
  const correction = m.v128.and(m.v128.and(innerOdd, m.v128.xor(get(left), get(right))), lane.splat(m.i32.const(1)));
  const result = lane.sub(average, correction);
  // Keep the four inputs' initial evaluation order. Later reads use the
  // same values as the original high half, including any saved load tees.
  const effects = evaluation.filter(x => b.getExpressionId(x) === b.LocalSetId).map(value => m.drop(value));
  const replacement = effects.length ? m.block(null, [...effects, result], b.v128) : result;
  // An enclosing streaming loop can reuse these four loads. A scheduled
  // prefix leaves an original iteration to refresh the saved locals.
  boxInputs?.set(replacement, { bytes: bytes ? 1 : 2, inputs: low });
  return replacement;
}

function weightedAverageMode(speedBuild: boolean): "all" | "half-up" | undefined {
  const setting = process.env["AS_SIMD_WEIGHTED_AVERAGE"];
  if (setting !== undefined) return setting === "1" ? "all" : undefined;
  const engine = process.env["AS_SIMD_ENGINE"];
  if (engine !== "v8" && engine !== "jsc" && engine !== "wago") return;
  const target = simdTarget();
  if (target === "arm64") return "all";
  // Both signednesses and lane widths qualified with this rounding bias.
  if (target === "x64" && speedBuild) return "half-up";
  return undefined;
}

/** Recognize the signed half-up 3:1 blend emitted by the narrowing fold. */
export function signedQuarterHalfUp(m: b.Module, expr: number): boolean {
  const result = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (result.id !== b.BinaryId || result.op !== b.XorVec128) return false;
  const outer = b.getExpressionInfo(result.left) as b.BinaryInfo;
  if (outer.id !== b.BinaryId || (outer.op !== b.AvgrUVecI8x16 && outer.op !== b.AvgrUVecI16x8)) return false;
  const bits = outer.op === b.AvgrUVecI8x16 ? 8 : 16;
  const sign = 1 << (bits - 1);
  if (integerSplat(m, result.right, bits) !== sign) return false;
  const sample = b.getExpressionInfo(outer.left) as b.BinaryInfo;
  const flip = b.getExpressionInfo(outer.right) as b.UnaryInfo;
  if (sample.id !== b.BinaryId || sample.op !== b.XorVec128 ||
      integerSplat(m, sample.right, bits) !== sign || flip.id !== b.UnaryId || flip.op !== b.NotVec128) return false;
  const inner = b.getExpressionInfo(flip.value) as b.BinaryInfo;
  if (inner.id !== b.BinaryId || inner.op !== outer.op) return false;
  return [inner.left, inner.right].every(expr => {
    const bias = b.getExpressionInfo(expr) as b.BinaryInfo;
    return bias.id === b.BinaryId && bias.op === b.XorVec128 && integerSplat(m, bias.right, bits) === sign - 1;
  });
}

function weightedHalf(m: b.Module, expr: number, bytes: boolean, signed: boolean, high: boolean) {
  const shift = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
  const shr = bytes ? signed ? b.ShrSVecI16x8 : b.ShrUVecI16x8 : signed ? b.ShrSVecI32x4 : b.ShrUVecI32x4;
  if (shift.id !== b.SIMDShiftId || shift.op !== shr) return;
  const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
  if (count.id !== b.ConstId || count.value !== 2) return;
  const add = bytes ? b.AddVecI16x8 : b.AddVecI32x4;
  const width = bytes ? 16 : 32;
  const sum = b.getExpressionInfo(shift.vec) as b.BinaryInfo;
  if (sum.id !== b.BinaryId || sum.op !== add) return;
  const rightBias = integerSplat(m, sum.right, width);
  const leftBias = integerSplat(m, sum.left, width);
  const bias = rightBias ?? leftBias ?? 0;
  if (bias < 0 || bias > 3) return;
  const pair = rightBias !== undefined ? sum.left : leftBias !== undefined ? sum.right : shift.vec;
  const weighted = b.getExpressionInfo(pair) as b.BinaryInfo;
  if (weighted.id !== b.BinaryId || weighted.op !== add) return;
  const mul = bytes ? b.MulVecI16x8 : b.MulVecI32x4;
  for (const [candidate, other] of [[weighted.left, weighted.right], [weighted.right, weighted.left]]) {
    const product = b.getExpressionInfo(candidate) as b.BinaryInfo;
    if (product.id !== b.BinaryId || product.op !== mul) continue;
    const input = integerSplat(m, product.right, width) === 3 ? product.left :
      integerSplat(m, product.left, width) === 3 ? product.right : 0;
    if (!input) continue;
    const inputs = extendedInputs({ ...weighted, left: input, right: other }, bytes, signed, high);
    // The generated average evaluates the weighted input first. Only
    // reorder the original low operands when both are inert local reads.
    if (inputs && (candidate === weighted.left || high || inputs.every(x => b.getExpressionId(x) === b.LocalGetId)))
      return { inputs, bias };
  }
  return undefined;
}

export function sameInputs(
  left: number,
  right: number,
  repeatedLeft: number,
  repeatedRight: number,
  commutative: boolean,
): boolean {
  if (
    b.getExpressionId(repeatedLeft) !== b.LocalGetId ||
    b.getExpressionId(repeatedRight) !== b.LocalGetId
  )
    return false;
  const a = local(left),
    c = local(right);
  const x = local(repeatedLeft),
    y = local(repeatedRight);
  if (
    a < 0 ||
    c < 0 ||
    a === c ||
    !((a === x && c === y) || (commutative && a === y && c === x))
  )
    return false;
  // A nested assignment in the second operand could change the first local
  // before the second use. Keep both original tees and their load order.
  const second = b.getExpressionInfo(right) as b.LocalSetInfo;
  if (second.id === b.LocalSetId && !preservesLocal(second.value, a)) return false;
  return true;
}

export function packedQuarterAverage(m: b.Module, bits: 8 | 16, signed: boolean, bias: number,
  a: number, repeatedA: number, other: number): number {
  const lane = bits === 8 ? m.i8x16 : m.i16x8;
  const sign = signed ? 1 << (bits - 1) : 0;
  const full = (1 << bits) - 1;
  const inner = sign ^ (bias & 1 ? 0 : full);
  const outer = sign ^ (bias & 2 ? 0 : full);
  const mask = (value: number, bits: number) => bits === 0 ? value :
    bits === full ? m.v128.not(value) : m.v128.xor(value, lane.splat(m.i32.const(bits)));
  const mean = lane.avgr_u(mask(repeatedA, inner), mask(other, inner));
  return mask(lane.avgr_u(mask(a, outer), mask(mean, inner ^ outer)), outer);
}

function repeatedSquare(low: [number, number], high: [number, number]): boolean {
  const index = local(low[0]);
  return index >= 0 && [low[1], ...high].every(expr =>
    b.getExpressionId(expr) === b.LocalGetId && local(expr) === index);
}

// Signed Q15 multiplication rounds by adding half a unit before shifting.
// Only (-32768 * -32768) rounds to 32768. Signed narrowing clamps that lane.
function roundedProduct(m: b.Module, expr: number, high: boolean, knownBias = -1):
  { inputs: [number, number]; biasLocal: number; biasTee: number } | undefined {
  const shift = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
  if (shift.id !== b.SIMDShiftId || shift.op !== b.ShrSVecI32x4) return;
  const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
  if (count.id !== b.ConstId || count.value !== 15) return;
  const sum = b.getExpressionInfo(shift.vec) as b.BinaryInfo;
  if (sum.id !== b.BinaryId || sum.op !== b.AddVecI32x4) return;
  const bias = 1 << 14;
  let product: number;
  let biasLocal = -1, biasTee = 0;
  const right = b.getExpressionInfo(sum.right) as b.LocalSetInfo;
  if (!high && right.id === b.LocalSetId && right.isTee && integerSplat(m, right.value, 32) === bias) {
    product = sum.left;
    biasLocal = right.index;
    biasTee = sum.right;
  } else if (high && right.id === b.LocalGetId && knownBias >= 0 && right.index === knownBias) {
    product = sum.left;
  } else if (integerSplat(m, sum.right, 32) === bias) product = sum.left;
  else if (integerSplat(m, sum.left, 32) === bias) product = sum.right;
  else return;
  const mul = b.getExpressionInfo(product) as b.BinaryInfo;
  if (mul.id !== b.BinaryId) return;
  if (mul.op === (high ? b.ExtMulHighSVecI32x4 : b.ExtMulLowSVecI32x4))
    return { inputs: [mul.left, mul.right], biasLocal, biasTee };
  const inputs = mul.op === b.MulVecI32x4 && extendedInputs(mul, false, true, high);
  return inputs ? { inputs, biasLocal, biasTee } : undefined;
}

// Match (extend(a) + extend(b) + bias) >> 1 for bias zero or one.
// Its result fits the original lane, so narrowing cannot saturate.
function widenedHalf(
  m: b.Module,
  expr: number,
  bytes: boolean,
  signed: boolean,
  high: boolean,
): { inputs: [number, number]; up: boolean } | undefined {
  const shift = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
  const shiftOp = bytes ? signed ? b.ShrSVecI16x8 : b.ShrUVecI16x8 :
    signed ? b.ShrSVecI32x4 : b.ShrUVecI32x4;
  if (shift.id !== b.SIMDShiftId || shift.op !== shiftOp) return;
  const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
  if (count.id !== b.ConstId || count.value !== 1) return;
  const add = bytes ? b.AddVecI16x8 : b.AddVecI32x4;
  const biased = b.getExpressionInfo(shift.vec) as b.BinaryInfo;
  if (biased.id !== b.BinaryId || biased.op !== add) return;
  const width = bytes ? 16 : 32;
  const right = integerSplat(m, biased.right, width);
  const left = integerSplat(m, biased.left, width);
  const pair = right === 0 || right === 1 ? biased.left :
    left === 0 || left === 1 ? biased.right : shift.vec;
  const sum = b.getExpressionInfo(pair) as b.BinaryInfo;
  if (sum.id !== b.BinaryId || sum.op !== add) return;
  const inputs = extendedInputs(sum, bytes, signed, high);
  return inputs ? { inputs, up: right === 1 || left === 1 } : undefined;
}

function extendedInputs(
  sum: b.BinaryInfo,
  bytes: boolean,
  signed: boolean,
  high: boolean,
): [number, number] | undefined {
  const a = signedExtension(sum.left, bytes, high), c = signedExtension(sum.right, bytes, high);
  if (a?.signed === signed && c?.signed === signed) return [a.value, c.value];
  return undefined;
}

function signedExtension(expr: number, bytes: boolean, high: boolean) {
  const input = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (input.id !== b.UnaryId) return;
  const signed = bytes ? high ? b.ExtendHighSVecI8x16ToVecI16x8 : b.ExtendLowSVecI8x16ToVecI16x8 :
    high ? b.ExtendHighSVecI16x8ToVecI32x4 : b.ExtendLowSVecI16x8ToVecI32x4;
  const unsigned = bytes ? high ? b.ExtendHighUVecI8x16ToVecI16x8 : b.ExtendLowUVecI8x16ToVecI16x8 :
    high ? b.ExtendHighUVecI16x8ToVecI32x4 : b.ExtendLowUVecI16x8ToVecI32x4;
  if (input.op === signed || input.op === unsigned) return { value: input.value, signed: input.op === signed };
  return undefined;
}
