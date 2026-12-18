@inline function pcm(ptr: usize): v128 {
  return v128.load16x4_s(ptr);
}

@inline function scale(samples: v128, coefficient: i32): v128 {
  return i32x4.mul(samples, i32x4.splat(coefficient));
}

@inline function rounded(sum: v128): v128 {
  return i32x4.shr_s(i32x4.add(sum, i32x4.splat(16384)), 15);
}

@inline function safeSpan(dst: usize, src: usize, blocks: u32, stride: u32, extent: u32): bool {
  const readEnd = u64(src) + u64(blocks - 1) * stride + extent;
  const writeEnd = u64(dst) + u64(blocks) * 16;
  const limit = u64(memory.size()) << 16;
  return readEnd <= limit && writeEnd <= limit &&
    (readEnd <= u64(dst) || writeEnd <= u64(src) || (stride == 16 && dst <= src));
}

@inline function smooth(a: v128, b: v128, c: v128, d: v128, e: v128, f: v128, g: v128): v128 {
  const edge = scale(i32x4.add(a, g), 211);
  const near = scale(i32x4.add(b, f), 1129);
  const shoulders = scale(i32x4.add(c, e), 4081);
  return i32x4.add(i32x4.add(edge, near), i32x4.add(shoulders, scale(d, 21926)));
}

// Symmetric fixed-point FIR. The coefficients sum to one in Q15.
export function smoothPcm(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HAND && blocks >= 32 && safeSpan(dst, src, blocks, 8, 20)) {
    let a = pcm(src), b = pcm(src + 2), c = pcm(src + 4);
    while (blocks > 1) {
      const d = pcm(src + 6), e = pcm(src + 8), f = pcm(src + 10), g = pcm(src + 12);
      v128.store(dst, rounded(smooth(a, b, c, d, e, f, g)));
      a = e; b = f; c = g;
      dst += 16;
      src += 8;
      --blocks;
    }
  }
  while (blocks--) {
    let sum: v128;
    if (HAND) {
      sum = smooth(pcm(src), pcm(src + 2), pcm(src + 4), pcm(src + 6), pcm(src + 8), pcm(src + 10), pcm(src + 12));
    } else {
      sum = i32x4.add(scale(pcm(src), 211), scale(pcm(src + 2), 1129));
      sum = i32x4.add(sum, scale(pcm(src + 4), 4081));
      sum = i32x4.add(sum, scale(pcm(src + 6), 21926));
      sum = i32x4.add(sum, scale(pcm(src + 8), 4081));
      sum = i32x4.add(sum, scale(pcm(src + 10), 1129));
      sum = i32x4.add(sum, scale(pcm(src + 12), 211));
    }
    v128.store(dst, rounded(sum));
    dst += 16;
    src += 8;
  }
}

@inline function slope(a: v128, b: v128, c: v128, d: v128, e: v128, f: v128, g: v128, h: v128): v128 {
  const edge = scale(i32x4.sub(a, h), 29);
  const near = scale(i32x4.sub(g, b), 177);
  const shoulders = scale(i32x4.sub(c, f), 729);
  const middle = scale(i32x4.sub(e, d), 4512);
  return i32x4.add(i32x4.add(edge, near), i32x4.add(shoulders, middle));
}

// An antisymmetric FIR uses opposite coefficients on either side.
export function slopePcm(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HAND && blocks >= 32 && safeSpan(dst, src, blocks, 8, 22)) {
    let a = pcm(src), b = pcm(src + 2), c = pcm(src + 4), d = pcm(src + 6);
    while (blocks > 1) {
      const e = pcm(src + 8), f = pcm(src + 10), g = pcm(src + 12), h = pcm(src + 14);
      v128.store(dst, slope(a, b, c, d, e, f, g, h));
      a = e; b = f; c = g; d = h;
      dst += 16;
      src += 8;
      --blocks;
    }
  }
  while (blocks--) {
    let sum: v128;
    if (HAND) {
      sum = slope(pcm(src), pcm(src + 2), pcm(src + 4), pcm(src + 6), pcm(src + 8), pcm(src + 10), pcm(src + 12), pcm(src + 14));
    } else {
      sum = i32x4.sub(scale(pcm(src), 29), scale(pcm(src + 2), 177));
      sum = i32x4.add(sum, scale(pcm(src + 4), 729));
      sum = i32x4.sub(sum, scale(pcm(src + 6), 4512));
      sum = i32x4.add(sum, scale(pcm(src + 8), 4512));
      sum = i32x4.sub(sum, scale(pcm(src + 10), 729));
      sum = i32x4.add(sum, scale(pcm(src + 12), 177));
      sum = i32x4.sub(sum, scale(pcm(src + 14), 29));
    }
    v128.store(dst, sum);
    dst += 16;
    src += 8;
  }
}

// Integer convolution for four interleaved channels with different weights.
export function channelFir(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const edge = i32x4(3, -5, 7, i32.MIN_VALUE);
  const middle = i32x4(19, 23, -29, 31);
  if (HAND && blocks >= 32 && safeSpan(dst, src, blocks, 16, 64)) {
    let a = v128.load(src), b = v128.load(src, 16), c = v128.load(src, 32);
    while (blocks > 1) {
      const d = v128.load(src, 48);
      const sum = i32x4.add(i32x4.mul(i32x4.sub(a, d), edge), i32x4.mul(i32x4.add(b, c), middle));
      v128.store(dst, sum);
      a = b; b = c; c = d;
      dst += 16;
      src += 16;
      --blocks;
    }
  }
  while (blocks--) {
    const a = v128.load(src), b = v128.load(src, 16);
    const c = v128.load(src, 32), d = v128.load(src, 48);
    const sum = HAND ? i32x4.add(i32x4.mul(i32x4.sub(a, d), edge), i32x4.mul(i32x4.add(b, c), middle)) :
      i32x4.add(i32x4.mul(a, edge),
        i32x4.add(i32x4.mul(b, middle), i32x4.sub(i32x4.mul(c, middle), i32x4.mul(d, edge))));
    v128.store(dst, sum);
    dst += 16;
    src += 16;
  }
}
