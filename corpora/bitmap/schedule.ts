const SCHEDULE: i32 = 0;

// The wide paths operate only on independent, in-bounds byte spans.
// The original loop retains its load/store order for all other buffers.
@inline function readable(ptr: usize, bytes: u64, limit: u64): bool {
  return <u64>ptr + bytes <= limit;
}

@inline function independent(dst: usize, src: usize, bytes: u64): bool {
  return dst <= src || <u64>src + bytes <= dst;
}

@inline function parity(dst: usize, a: usize, b: usize): v128 {
  return v128.xor(v128.xor(v128.load(a), v128.load(b)), v128.load(dst));
}

@inline function words(dst: usize, a: usize, b: usize): void {
  const lo = load<u64>(a) ^ load<u64>(b) ^ load<u64>(dst);
  const hi = load<u64>(a, 8) ^ load<u64>(b, 8) ^ load<u64>(dst, 8);
  store<u64>(dst, hi, 8);
  store<u64>(dst, lo);
}

export function raidParity(dst: usize, a: usize, b: usize, count: u32): void {
  if (count >= 16) {
    const bytes = <u64>count << 4;
    const limit = <u64>memory.size() << 16;
    if (readable(dst, bytes, limit) && readable(a, bytes, limit) &&
        readable(b, bytes, limit) && independent(dst, a, bytes) &&
        independent(dst, b, bytes)) {
      let groups = count >> 2;
      count &= 3;
      do {
        if (SCHEDULE == 1) {
          const x0 = parity(dst, a, b);
          const x1 = parity(dst + 16, a + 16, b + 16);
          const x2 = parity(dst + 32, a + 32, b + 32);
          const x3 = parity(dst + 48, a + 48, b + 48);
          v128.store(dst, x0);
          v128.store(dst, x1, 16);
          v128.store(dst, x2, 32);
          v128.store(dst, x3, 48);
        } else {
          if (SCHEDULE >= 2) {
            words(dst, a, b);
          } else {
            v128.store(dst, parity(dst, a, b));
          }
          if (SCHEDULE == 3) {
            words(dst + 16, a + 16, b + 16);
          } else {
            v128.store(dst, parity(dst + 16, a + 16, b + 16), 16);
          }
          if (SCHEDULE >= 2) {
            words(dst + 32, a + 32, b + 32);
          } else {
            v128.store(dst, parity(dst + 32, a + 32, b + 32), 32);
          }
          if (SCHEDULE == 3) {
            words(dst + 48, a + 48, b + 48);
          } else {
            v128.store(dst, parity(dst + 48, a + 48, b + 48), 48);
          }
        }
        dst += 64;
        a += 64;
        b += 64;
      } while (--groups);
    }
  }
  while (count--) {
    v128.store(dst, parity(dst, a, b));
    a += 16;
    b += 16;
    dst += 16;
  }
}
