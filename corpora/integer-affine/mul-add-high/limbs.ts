function productUpper(left: u64, right: u64): u64 {
  const leftLow = left & 0xffffffff, leftHigh = left >> 32;
  const rightLow = right & 0xffffffff, rightHigh = right >> 32;
  const first = rightLow * leftLow;
  const cross = (first >> 32) + leftHigh * rightLow;
  let middle = cross & 0xffffffff;
  middle = middle + rightHigh * leftLow;
  return rightHigh * leftHigh + (cross >> 32) + (middle >> 32);
}

@inline export function carryOut(left: u64, incomingFactor: u64, offset: u64): u64 {
  const base = left * incomingFactor;
  const upper = productUpper(left, incomingFactor);
  return u64(base + offset < base) + upper;
}
