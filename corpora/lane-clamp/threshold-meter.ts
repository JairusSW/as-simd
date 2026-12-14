@inline function render(input: v128, kind: i32): v128 {
  if (kind == 0) return i8x16.add_sat_u(i8x16.add_sat_u(input, i8x16.splat(8)), i8x16.splat(16));
  if (kind == 1) return i8x16.sub_sat_u(input, i8x16.splat(32));
  if (kind == 2) return i16x8.add_sat_s(i16x8.splat(7000), input);
  return i16x8.sub_sat_s(input, i16x8.splat(7000));
}

@inline function inputMask(value: v128, kind: i32): v128 {
  if (kind == 0) return i8x16.gt_u(value, i8x16.splat(-80));
  if (kind == 1) return i8x16.ge_u(i8x16.splat(64), value);
  if (kind == 2) return i16x8.ge_s(value, i16x8.splat(25767));
  return i16x8.le_s(value, i16x8.splat(-25768));
}

@inline function canInterleave(dst: usize, src: usize, blocks: u32): bool {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return u64(dst) + span <= limit && u64(src) + span <= limit &&
    (dst <= src || u64(src) + span <= u64(dst));
}

@inline function handMeter(dst: usize, src: usize, blocks: u32, kind: i32): u32 {
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks;) {
    const end = i + min<u32>(124, blocks - i);
    let sum = i32x4.splat(0);
    for (; i < end; ++i) {
      const offset = usize(i) << 4;
      const input = v128.load(src + offset);
      const flags = inputMask(input, kind);
      v128.store(dst + offset, render(input, kind));
      sum = kind < 2 ? i8x16.sub(sum, flags) : i16x8.sub(sum, flags);
    }
    const halves = kind < 2 ? i16x8.extadd_pairwise_i8x16_u(sum) : sum;
    const words = i32x4.extadd_pairwise_i16x8_u(halves);
    count += i32x4.extract_lane(words, 0) + i32x4.extract_lane(words, 1) +
      i32x4.extract_lane(words, 2) + i32x4.extract_lane(words, 3);
  }
  return count;
}

export function highlightMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && canInterleave(dst, src, blocks)) return handMeter(dst, src, blocks, 0);
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i8x16.add_sat_u(
      i8x16.add_sat_u(v128.load(src + (usize(i) << 4)), i8x16.splat(8)), i8x16.splat(16),
    ));
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i)
    count += popcnt(i8x16.bitmask(i8x16.gt_u(v128.load(dst + (usize(i) << 4)), i8x16.splat(-56))));
  return count;
}
export function shadowMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && canInterleave(dst, src, blocks)) return handMeter(dst, src, blocks, 1);
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i8x16.sub_sat_u(v128.load(src + (usize(i) << 4)), i8x16.splat(32)));
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i)
    count += popcnt(i8x16.bitmask(i8x16.ge_u(i8x16.splat(32), v128.load(dst + (usize(i) << 4)))));
  return count;
}
export function pcmGateMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && canInterleave(dst, src, blocks)) return handMeter(dst, src, blocks, 2);
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i16x8.add_sat_s(i16x8.splat(7000), v128.load(src + (usize(i) << 4))));
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i)
    count += popcnt(i16x8.bitmask(i16x8.eq(v128.load(dst + (usize(i) << 4)), i16x8.splat(32767))));
  return count;
}
export function pcmFloorMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && canInterleave(dst, src, blocks)) return handMeter(dst, src, blocks, 3);
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i16x8.sub_sat_s(v128.load(src + (usize(i) << 4)), i16x8.splat(7000)));
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i)
    count += popcnt(i16x8.bitmask(i16x8.eq(v128.load(dst + (usize(i) << 4)), i16x8.splat(-32768))));
  return count;
}
