type SaturatingLaneOps<T> = {
  splat(value: number): T;
  xor(a: T, b: T): T;
  addSigned(a: T, b: T): T;
  addUnsigned(a: T, b: T): T;
  subUnsigned(a: T, b: T): T;
  subSigned(a: T, b: T): T;
  minUnsigned(a: T, b: T): T;
  maxSigned(a: T, b: T): T;
};

/** Clip a widened sum or difference in the original lane by changing its representation. */
export function crossSignSaturation<T>(
  ops: SaturatingLaneOps<T>, width: 8 | 16, add: boolean, signedResult: boolean,
  a: T, signedA: boolean, b: T, signedB: boolean, unsignedClamp = false,
): T | undefined {
  const top = 1 << (width - 1);
  const center = (value: T) => ops.xor(value, ops.splat(top));

  if (signedA === signedB) {
    if (signedResult === signedA) return;
    if (!add) return signedResult ? ops.subSigned(center(a), center(b)) :
      ops.subUnsigned(center(a), center(b));
    if (signedResult) return ops.minUnsigned(ops.addUnsigned(a, b), ops.splat(top - 1));
    if (unsignedClamp) {
      // Biased a minus the complement of biased b is a + b + 1.
      // Positive sums are at most 2*top-2. Both unsigned clamps are exact.
      const plusOne = ops.subUnsigned(center(a), ops.xor(b, ops.splat(top - 1)));
      return ops.subUnsigned(plusOne, ops.splat(1));
    }
    return;
  }

  if (signedResult) {
    // For signed x and unsigned y, x + y + top is (x + top) + y.
    // Clipping in unsigned order and flipping the sign bit gives the signed result.
    if (add) return center(ops.addUnsigned(signedA ? center(a) : a, signedB ? center(b) : b));
    if (signedA) return center(ops.subUnsigned(center(a), b));
    // y - x + top is y + (top - 1 - x) + 1. The middle term is
    // the complement of the biased signed operand and fits one lane.
    const opposite = ops.xor(b, ops.splat(top - 1));
    return center(ops.addUnsigned(ops.addUnsigned(a, opposite), ops.splat(1)));
  }
  if (!add && signedA) {
    // A negative left operand always clips to zero against an unsigned right operand.
    return ops.subUnsigned(ops.maxSigned(a, ops.splat(0)), b);
  }
  if (unsignedClamp) {
    // Move the unsigned operand into signed order. The same saturation
    // interval, shifted by top, can now be computed with signed arithmetic.
    if (add) return center(ops.addSigned(signedA ? a : center(a), signedB ? b : center(b)));
    return center(ops.subSigned(center(a), b));
  }
  return;
}
