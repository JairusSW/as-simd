@inline function echo(a: v128, b: v128, c: v128, d: v128): v128 {
  const first = i32x4.add(i32x4.mul(a, i32x4.splat(19841)), i32x4.mul(b, i32x4.splat(5123)));
  const second = i32x4.sub(i32x4.mul(d, i32x4.splat(1421)), i32x4.mul(c, i32x4.splat(3097)));
  return i32x4.shr_s(i32x4.add(i32x4.add(first, second), i32x4.splat(16384)), 15);
}

@inline function channel(a: v128, b: v128, c: v128, d: v128): v128 {
  const left = i32x4.add(i32x4.mul(a, i32x4(3, 5, -7, 13)), i32x4.mul(b, i32x4(-5, 11, 17, -3)));
  const right = i32x4.add(i32x4.mul(c, i32x4(7, -13, 3, 19)), i32x4.mul(d, i32x4(23, 3, -11, 5)));
  return i32x4.add(left, right);
}

@inline function sample<T>(src: usize, offset: usize): v128 {
  return sizeof<T>() == 2 ? v128.load16x4_s(src + offset) : v128.load(src + offset);
}

@inline function handwritten<T>(dst: usize, src: usize, blocks: u32): u32 {
  const step = sizeof<T>() * 4;
  if (blocks < 32) return 0;
  const readEnd = u64(src) + (u64(blocks) + 6) * step;
  const writeEnd = u64(dst) + u64(blocks) * 16;
  const limit = u64(memory.size()) << 16;
  if (readEnd > limit || writeEnd > limit) return 0;
  if (readEnd > u64(dst) && writeEnd > u64(src) && (step != 16 || dst > src)) return 0;
  let a = sample<T>(src, 0), b = sample<T>(src, step);
  let c = sample<T>(src, 2 * step), d = sample<T>(src, 3 * step);
  let e = sample<T>(src, 4 * step), f = sample<T>(src, 5 * step);
  for (let i: u32 = 0; i < blocks; ++i) {
    const g = sample<T>(src, 6 * step);
    v128.store(dst, sizeof<T>() == 2 ? echo(a, c, e, g) : channel(a, c, e, g));
    a = b; b = c; c = d; d = e; e = f; f = g;
    src += step; dst += 16;
  }
  return blocks;
}

export function sparseEchoPcm(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HAND && handwritten<i16>(dst, src, blocks)) return;
  while (blocks--) {
    v128.store(dst, echo(v128.load16x4_s(src), v128.load16x4_s(src, 16),
      v128.load16x4_s(src, 32), v128.load16x4_s(src, 48)));
    src += 8; dst += 16;
  }
}

export function dilatedChannels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HAND && handwritten<i32>(dst, src, blocks)) return;
  while (blocks--) {
    v128.store(dst, channel(v128.load(src), v128.load(src, 32), v128.load(src, 64), v128.load(src, 96)));
    src += 16; dst += 16;
  }
}
