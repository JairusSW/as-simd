// Channel-interleaved horizontal extrema. A block is 16 output bytes.

// Keep each read and write in its original order even for overlapping spans.

@inline function rgbDilateVector(dst: usize, src: usize): void {
  const t0 = v128.load(src);
  const t1 = v128.load(src, 3);
  const t2 = v128.load(src, 6);
  v128.store(dst, i8x16.max_u(i8x16.max_u(t0, t1), t2));
}

@inline function rgbaErodeVector(dst: usize, src: usize): void {
  const t0 = v128.load(src);
  const t1 = v128.load(src, 4);
  const t2 = v128.load(src, 8);
  v128.store(dst, i8x16.min_u(i8x16.min_u(t0, t1), t2));
}

@inline function stereoMinVector(dst: usize, src: usize): void {
  const t0 = v128.load(src);
  const t1 = v128.load(src, 4);
  const t2 = v128.load(src, 8);
  v128.store(dst, i16x8.min_s(i16x8.min_s(t0, t1), t2));
}

@inline function stereoPeakVector(dst: usize, src: usize): void {
  const t0 = v128.load(src);
  const t1 = v128.load(src, 8);
  const t2 = v128.load(src, 16);
  v128.store(dst, i32x4.max_s(i32x4.max_s(t0, t1), t2));
}

@inline function rgbaDilate5Vector(dst: usize, src: usize): void {
  const t0 = v128.load(src);
  const t1 = v128.load(src, 4);
  const t2 = v128.load(src, 8);
  const t3 = v128.load(src, 12);
  const t4 = v128.load(src, 16);
  v128.store(dst, i8x16.max_u(i8x16.max_u(i8x16.max_u(t0, t1), t2), i8x16.max_u(t3, t4)));
}

@inline function filter(dst: usize, src: usize, kind: i32): void {
  if (kind == 0) rgbDilateVector(dst, src);
  else if (kind == 1) rgbaErodeVector(dst, src);
  else if (kind == 2) stereoMinVector(dst, src);
  else if (kind == 3) stereoPeakVector(dst, src);
  else rgbaDilate5Vector(dst, src);
}

@inline function unrolled(dst: usize, src: usize, blocks: u32, kind: i32): u32 {
  while (blocks >= 4) {
    filter(dst, src, kind);
    filter(dst + 16, src + 16, kind);
    filter(dst + 32, src + 32, kind);
    filter(dst + 48, src + 48, kind);
    dst += 64;
    src += 64;
    blocks -= 4;
  }
  while (blocks--) {
    filter(dst, src, kind);
    dst += 16;
    src += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + blocks;
}

export function rgbDilate(dst: usize, src: usize, blocks: u32): u32 {
  return unrolled(dst, src, blocks, 0);
}

export function rgbaErode(dst: usize, src: usize, blocks: u32): u32 {
  return unrolled(dst, src, blocks, 1);
}

export function stereoMin(dst: usize, src: usize, blocks: u32): u32 {
  return unrolled(dst, src, blocks, 2);
}

export function stereoPeak(dst: usize, src: usize, blocks: u32): u32 {
  return unrolled(dst, src, blocks, 3);
}

export function rgbaDilate5(dst: usize, src: usize, blocks: u32): u32 {
  return unrolled(dst, src, blocks, 4);
}
