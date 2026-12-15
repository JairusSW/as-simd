// Ordinary SIMD source. Every operation wraps at the 64-bit lane width.
const pcgMultiplier: i64 = 6364136223846793005;
const pcgIncrement: i64 = 1442695040888963407;

@inline function advance(x: v128): v128 {
  return i64x2.add(i64x2.mul(x, i64x2.splat(pcgMultiplier)), i64x2.splat(pcgIncrement));
}

export function pcgAdvance(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, advance(advance(advance(v128.load(a)))));
    dst += 16;
    a += 16;
  }
}

// Two independent affine tags for alternating record fields.
export function recordTags(dst: usize, a: usize, b: usize, blocks: u32): void {
  const mix = i64x2(0x9e3779b185ebca87, 0xc2b2ae3d27d4eb4f);
  const tag = i64x2(17, -13);
  while (blocks--) {
    v128.store(dst, i64x2.add(i64x2.mul(v128.load(a), mix), tag));
    dst += 16;
    a += 16;
  }
}

// Lane-by-lane products with the low 64 bits retained.
export function channelProducts(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i64x2.mul(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

// Update two modular accumulators with a fixed weight.
export function weightedAccumulate(dst: usize, a: usize, b: usize, blocks: u32): void {
  const weight = i64x2.splat(0xbf58476d1ce4e5b9);
  while (blocks--) {
    v128.store(dst, i64x2.add(i64x2.mul(v128.load(a), weight), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
