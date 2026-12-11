@inline
function simdQuiet(p: usize): u32 {
  const biased = i16x8.add(load<v128>(p), i16x8.splat(512));
  return u32(!v128.any_true(v128.and(biased, i16x8.splat(-1024))));
}

@inline
function wordOutside(word: u64): u64 {
  const low: u64 = 0x7fff7fff7fff7fff;
  const high: u64 = 0x8000800080008000;
  const bias: u64 = 0x0200020002000200;
  return (((word & low) + bias) ^ (word & high)) & 0xfc00fc00fc00fc00;
}

@inline
function wordQuiet(p: usize): u32 {
  const lo = load<u64>(p), hi = load<u64>(p, 8);
  return u32((wordOutside(lo) | wordOutside(hi)) == 0);
}

export function quietBlocks(p: usize, blocks: i32): u32 {
  let a: u32 = 0, b: u32 = 0, c: u32 = 0, d: u32 = 0;
  let i = 0;
  const end = blocks & ~3;
  for (; i < end; i += 4) {
    a += PCM_GP_BLOCKS == 4 ? wordQuiet(p) : simdQuiet(p);
    b += PCM_GP_BLOCKS >= 1 ? wordQuiet(p + 16) : simdQuiet(p + 16);
    c += PCM_GP_BLOCKS == 4 ? wordQuiet(p + 32) : simdQuiet(p + 32);
    d += PCM_GP_BLOCKS >= 2 ? wordQuiet(p + 48) : simdQuiet(p + 48);
    p += 64;
  }
  for (; i < blocks; i++) {
    a += PCM_GP_BLOCKS == 4 ? wordQuiet(p) : simdQuiet(p);
    p += 16;
  }
  return a + b + c + d;
}
