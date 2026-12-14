@inline function safeToJoin(dst: usize, src: usize, blocks: u32): bool {
  const bytes = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return u64(dst) + bytes <= limit && u64(src) + bytes <= limit &&
    (dst <= src || u64(src) + bytes <= u64(dst));
}

export function exposureBias(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HAND && safeToJoin(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; ++i)
      v128.store(dst + (usize(i) << 4), i8x16.add_sat_u(v128.load(src + (usize(i) << 4)), i8x16.splat(60)));
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i8x16.add_sat_u(v128.load(src + (usize(i) << 4)), i8x16.splat(16)));
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i8x16.add_sat_u(v128.load(dst + (usize(i) << 4)), i8x16.splat(32)));
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i8x16.add_sat_u(v128.load(dst + (usize(i) << 4)), i8x16.splat(12)));
}

export function blackLevel(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const p = usize(i) << 4;
    if (HAND) v128.store(dst + p, i8x16.min_u(i8x16.max_u(v128.load(src + p), i8x16.splat(8)), i8x16.splat(-25)));
    else v128.store(dst + p, i8x16.sub_sat_u(
      i8x16.add_sat_u(i8x16.sub_sat_u(i8x16.add_sat_u(v128.load(src + p), i8x16.splat(24)), i8x16.splat(32)),
        i8x16.splat(12)),
      i8x16.splat(4),
    ));
  }
}

export function pcmOffset(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const p = usize(i) << 4;
    if (HAND) v128.store(dst + p, i16x8.add(i16x8.max_s(v128.load(src + p), i16x8.splat(6232)), i16x8.splat(26536)));
    else v128.store(dst + p, v128.sub_sat<i16>(
      v128.sub_sat<i16>(v128.sub_sat<i16>(v128.load(src + p), v128.splat<i16>(20000)), v128.splat<i16>(12000)),
      v128.splat<i16>(7000),
    ));
  }
}

export function pcmDcRecovery(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HAND && safeToJoin(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; ++i)
      v128.store(dst + (usize(i) << 4),
        i16x8.min_s(i16x8.max_s(v128.load(src + (usize(i) << 4)), i16x8.splat(-22768)), i16x8.splat(26767)));
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i16x8.add_sat_s(v128.load(src + (usize(i) << 4)), i16x8.splat(6000)));
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i16x8.sub_sat_s(v128.load(dst + (usize(i) << 4)), i16x8.splat(16000)));
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i16x8.add_sat_s(v128.load(dst + (usize(i) << 4)), i16x8.splat(12000)));
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), i16x8.sub_sat_s(v128.load(dst + (usize(i) << 4)), i16x8.splat(2000)));
}
