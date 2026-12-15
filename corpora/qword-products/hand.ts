// Handwritten GP reference. Read both words before either store. The high
// store checks the upper end of the original 16-byte store before writing.
@inline function words(dst: usize, a: usize, b: usize, mode: i32): void {
  let lo = load<u64>(a), hi = load<u64>(a, 8);
  if (mode == 0) {
    lo = lo * 793875393913628917 + u64(-7280499659394350823);
    hi = hi * 793875393913628917 + u64(-7280499659394350823);
  } else if (mode == 1) {
    lo = lo * 0x9e3779b185ebca87 + 17;
    hi = hi * 0xc2b2ae3d27d4eb4f - 13;
  } else if (mode == 2) {
    lo *= load<u64>(b);
    hi *= load<u64>(b, 8);
  } else {
    lo = lo * 0xbf58476d1ce4e5b9 + load<u64>(b);
    hi = hi * 0xbf58476d1ce4e5b9 + load<u64>(b, 8);
  }
  store<u64>(dst, hi, 8);
  store<u64>(dst, lo);
}

@inline function run(dst: usize, a: usize, b: usize, blocks: u32, mode: i32): void {
  while (blocks >= 4) {
    words(dst, a, b, mode);
    words(dst + 16, a + 16, b + 16, mode);
    words(dst + 32, a + 32, b + 32, mode);
    words(dst + 48, a + 48, b + 48, mode);
    dst += 64;
    a += 64;
    b += 64;
    blocks -= 4;
  }
  while (blocks--) {
    words(dst, a, b, mode);
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function pcgAdvance(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(dst, a, b, blocks, 0);
}

export function recordTags(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(dst, a, b, blocks, 1);
}

export function channelProducts(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(dst, a, b, blocks, 2);
}

export function weightedAccumulate(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(dst, a, b, blocks, 3);
}
