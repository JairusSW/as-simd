@inline function pair(a: usize, b: usize, offset: usize): v128 {
  return i16x8.add(v128.load(a + offset), v128.load(b + offset));
}

@inline function scale(value: v128, weight: i16): v128 {
  return i16x8.mul(value, i16x8.splat(weight));
}

@inline function align(lo: v128, hi: v128, lanes: i32): v128 {
  if (lanes == 1) return i16x8.shuffle(lo, hi, 1, 2, 3, 4, 5, 6, 7, 8);
  if (lanes == 2) return i16x8.shuffle(lo, hi, 2, 3, 4, 5, 6, 7, 8, 9);
  if (lanes == 3) return i16x8.shuffle(lo, hi, 3, 4, 5, 6, 7, 8, 9, 10);
  return i16x8.shuffle(lo, hi, 4, 5, 6, 7, 8, 9, 10, 11);
}

@inline function safe(dst: usize, src: usize, span: u64, halo: u64, limit: u64): bool {
  const end = u64(src) + span + halo;
  return end <= limit && (dst <= src || end <= u64(dst));
}

export function laplacianHalfwords3x3(dst: usize, a: usize, b: usize, c: usize, unused: usize, blocks: u32): void {
  if (HAND && blocks > 2) {
    const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit && safe(dst, a, span, 2, limit) &&
        safe(dst, b, span, 4, limit) && safe(dst, c, span, 2, limit)) {
      let center = v128.load(b);
      while (blocks > 1) {
        const next = v128.load(b, 16);
        const cross = i16x8.add(pair(a, c, 2), i16x8.add(center, align(center, next, 2)));
        v128.store(dst, i16x8.sub(cross, i16x8.shl(align(center, next, 1), 2)));
        center = next;
        dst += 16; a += 16; b += 16; c += 16;
        --blocks;
      }
    }
  }
  while (blocks--) {
    const cross = i16x8.add(pair(a, c, 2), i16x8.add(v128.load(b), v128.load(b, 4)));
    v128.store(dst, i16x8.sub(cross, i16x8.shl(v128.load(b, 2), 2)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}

@inline function ridge(out0: v128, out1: v128, out2: v128, c0: v128, c1: v128, c2: v128, c3: v128, c4: v128): v128 {
  const sides = i16x8.add(i16x8.add(out0, out2), i16x8.shl(out1, 1));
  const center = i16x8.add(i16x8.add(c0, c4), i16x8.shl(i16x8.add(c1, c3), 1));
  return i16x8.sub(scale(c2, 14), i16x8.add(sides, center));
}

export function ridgeHalfwords3x5(dst: usize, a: usize, b: usize, c: usize, unused: usize, blocks: u32): void {
  if (HAND && blocks > 2) {
    const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit && safe(dst, a, span, 6, limit) &&
        safe(dst, b, span, 8, limit) && safe(dst, c, span, 6, limit)) {
      let outer = pair(a, c, 2), center = v128.load(b);
      while (blocks > 1) {
        const outNext = pair(a, c, 18), next = v128.load(b, 16);
        v128.store(dst, ridge(outer, align(outer, outNext, 1), align(outer, outNext, 2), center,
          align(center, next, 1), align(center, next, 2), align(center, next, 3), align(center, next, 4)));
        outer = outNext; center = next;
        dst += 16; a += 16; b += 16; c += 16;
        --blocks;
      }
    }
  }
  while (blocks--) {
    v128.store(dst, ridge(pair(a, c, 2), pair(a, c, 4), pair(a, c, 6),
      v128.load(b), v128.load(b, 2), v128.load(b, 4), v128.load(b, 6), v128.load(b, 8)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}

@inline function emboss(out0: v128, out2: v128, out4: v128, in0: v128, in1: v128, in2: v128, in3: v128, in4: v128): v128 {
  const positive = i16x8.add(i16x8.add(in1, in3), scale(in2, 3));
  const negative = i16x8.add(i16x8.add(out0, out2), i16x8.add(out4, i16x8.add(in0, in4)));
  return i16x8.sub(positive, negative);
}

export function embossHalfwords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  if (HAND && blocks > 2) {
    const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit && safe(dst, a, span, 8, limit) && safe(dst, b, span, 8, limit) &&
        safe(dst, c, span, 8, limit) && safe(dst, d, span, 8, limit)) {
      let outer = pair(a, d, 0), inner = pair(b, c, 0);
      while (blocks > 1) {
        const outNext = pair(a, d, 16), inNext = pair(b, c, 16);
        v128.store(dst, emboss(outer, align(outer, outNext, 2), align(outer, outNext, 4), inner,
          align(inner, inNext, 1), align(inner, inNext, 2), align(inner, inNext, 3), align(inner, inNext, 4)));
        outer = outNext; inner = inNext;
        dst += 16; a += 16; b += 16; c += 16; d += 16;
        --blocks;
      }
    }
  }
  while (blocks--) {
    v128.store(dst, emboss(pair(a, d, 0), pair(a, d, 4), pair(a, d, 8),
      pair(b, c, 0), pair(b, c, 2), pair(b, c, 4), pair(b, c, 6), pair(b, c, 8)));
    dst += 16; a += 16; b += 16; c += 16; d += 16;
  }
}
