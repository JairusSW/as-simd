import * as ordered from "./masks";

@inline function predicate(src: usize, kind: i32): v128 {
  const value = v128.load(src);
  if (kind == 3) return i8x16.lt_u(value, i8x16.splat(32));
  if (kind == 2) return i16x8.le_s(value, i16x8.splat(-17));
  return i8x16.gt_u(value, i8x16.splat(kind == 0 ? 95 : -56));
}

@inline function classify(src: usize, kind: i32): u32 {
  const flags = predicate(src, kind);
  return kind == 2 ? u32(i16x8.bitmask(flags)) : u32(i8x16.bitmask(flags));
}

@inline function stencil<T>(bits: T, kind: i32): T {
  if (kind == 3) return bits & (bits >> 1) & (bits >> 2);
  const stride = kind == 1 ? 4 : 1;
  const b = bits >> stride, c = bits >> (2 * stride);
  const d = bits >> (3 * stride), e = bits >> (4 * stride);
  return kind == 0 ? c & (bits | d) & (b | (d & e)) : c | ((bits & d) | (b & (d | e)));
}

@inline function packedBytes(a: u64, b: u64, c: u64, kind: i32): u32 {
  return u32(stencil<u64>(a | b << 16 | c << 32, kind));
}

@inline function spreadHalfwordMasks(masks: u32): u64 {
  let words = u64(masks);
  words = (words | (words << 16)) & 0x0000ffff0000ffff;
  return (words | (words << 8)) & 0x00ff00ff00ff00ff;
}

@inline function stream(dst: usize, src: usize, blocks: u32, kind: i32, halo: u64): u32 {
  if (blocks < 5) return 0;
  const limit = u64(memory.size()) << 16;
  const inputEnd = u64(src) + u64(blocks) * 16 + halo;
  if (inputEnd > limit || u64(dst) + u64(blocks) * 2 > limit ||
      (dst > src && u64(dst) < inputEnd)) return 0;
  let previous = classify(src, kind);
  let done: u32 = 0;
  while (blocks - done > 4) {
    const input = src + done * 16;
    const output = dst + done * 2;
    if (kind == 2) {
      const low = u32(i8x16.bitmask(i8x16.narrow_i16x8_s(predicate(input + 16, kind), predicate(input + 32, kind))));
      const high = u32(i8x16.bitmask(i8x16.narrow_i16x8_s(predicate(input + 48, kind), predicate(input + 64, kind))));
      const bits = u64(previous) | (u64(low) << 8) | (u64(high) << 24);
      store<u64>(output, spreadHalfwordMasks(u32(stencil<u64>(bits, kind))));
      previous = high >> 8;
    } else {
      const a = classify(input + 16, kind);
      const b = classify(input + 32, kind);
      const c = classify(input + 48, kind);
      const d = classify(input + 64, kind);
      store<u32>(output, packedBytes(previous, a, b, kind));
      store<u32>(output, packedBytes(b, c, d, kind), 4);
      previous = d;
    }
    done += 4;
  }
  return done;
}

export function openByteMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const done = stream(dst, src, blocks, 0, 4);
  ordered.openByteMask(dst + done * 2, src + done * 16, unused, blocks - done);
}

export function closeChannelMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const done = stream(dst, src, blocks, 1, 16);
  ordered.closeChannelMask(dst + done * 2, src + done * 16, unused, blocks - done);
}

export function openHeightMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const done = stream(dst, src, blocks, 2, 8);
  ordered.openHeightMask(dst + done * 2, src + done * 16, unused, blocks - done);
}

export function darkNeighborhoodMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const done = stream(dst, src, blocks, 3, 2);
  ordered.darkNeighborhoodMask(dst + done * 2, src + done * 16, unused, blocks - done);
}
