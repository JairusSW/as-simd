@inline function combine(a: u64, b: u64, operation: i32): u64 {
  return operation == 0 ? a & b : operation == 1 ? a | b : a ^ b;
}

@inline function count(dst: usize, a: usize, b: usize, blocks: u32, operation: i32): u32 {
  let lowCount: u32 = 0, highCount: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const al = load<u64>(a + offset), ah = load<u64>(a + offset, 8);
    const bl = load<u64>(b + offset), bh = load<u64>(b + offset, 8);
    const lo = combine(al, bl, operation), hi = combine(ah, bh, operation);
    store<u64>(dst + offset, hi, 8);
    store<u64>(dst + offset, lo);
    if (FUSED) {
      lowCount += u32(popcnt(lo));
      highCount += u32(popcnt(hi));
    }
  }
  if (!FUSED) {
    for (let i: u32 = 0; i < blocks; ++i) {
      const offset = usize(i) << 4;
      lowCount += u32(popcnt(load<u64>(dst + offset)));
      highCount += u32(popcnt(load<u64>(dst + offset, 8)));
    }
  }
  return lowCount + highCount;
}

export function intersectionCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(dst, a, b, blocks, 0);
}

export function unionCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(dst, a, b, blocks, 1);
}

export function xorCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(dst, a, b, blocks, 2);
}
