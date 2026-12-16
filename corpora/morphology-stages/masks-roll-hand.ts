import * as ordered from "./masks";

@inline function classify(src: usize, kind: i32): u32 {
  const value = v128.load(src);
  if (kind == 3) return u32(i8x16.bitmask(i8x16.lt_u(value, i8x16.splat(32))));
  if (kind == 2) return u32(i16x8.bitmask(i16x8.le_s(value, i16x8.splat(-17))));
  return u32(i8x16.bitmask(i8x16.gt_u(value, i8x16.splat(kind == 0 ? 95 : -56))));
}

@inline function stencil(bits: u32, kind: i32): u16 {
  if (kind == 3) return u16(bits & (bits >> 1) & (bits >> 2));
  const stride = kind == 1 ? 4 : 1;
  const b = bits >> stride, c = bits >> (2 * stride);
  const d = bits >> (3 * stride), e = bits >> (4 * stride);
  return kind == 0 ? u16(c & (bits | d) & (b | (d & e))) :
    u16((c | ((bits & d) | (b & (d | e)))) & (kind == 2 ? 255 : 65535));
}

@inline function stream(dst: usize, src: usize, blocks: u32, kind: i32, halo: u64): u32 {
  if (blocks < 5) return 0;
  const limit = u64(memory.size()) << 16;
  const inputEnd = u64(src) + u64(blocks) * 16 + halo;
  if (inputEnd > limit || u64(dst) + u64(blocks) * 2 > limit ||
      (dst > src && u64(dst) < inputEnd)) return 0;
  const lanes = kind == 2 ? 8 : 16;
  let previous = classify(src, kind);
  let done: u32 = 0;
  while (blocks - done > 4) {
    const input = src + done * 16;
    const output = dst + done * 2;
    const a = classify(input + 16, kind);
    const b = classify(input + 32, kind);
    const c = classify(input + 48, kind);
    const d = classify(input + 64, kind);
    store<u16>(output, stencil(previous | (a << lanes), kind));
    store<u16>(output, stencil(a | (b << lanes), kind), 2);
    store<u16>(output, stencil(b | (c << lanes), kind), 4);
    store<u16>(output, stencil(c | (d << lanes), kind), 6);
    previous = d;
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
