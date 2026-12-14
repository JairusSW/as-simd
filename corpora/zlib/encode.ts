// A zlib stream containing DEFLATE stored blocks and an Adler-32 trailer.
@inline function horizontal(v: v128): u32 {
  return u32(i32x4.extract_lane(v, 0) + i32x4.extract_lane(v, 1) +
             i32x4.extract_lane(v, 2) + i32x4.extract_lane(v, 3));
}

// Sum eight bytes in four 16-bit fields with a widening multiply.
@inline function packedSum(word: u64): u32 {
  const mask: u64 = 0x00ff00ff00ff00ff;
  const pairs = (word & mask) + ((word >> 8) & mask);
  return u32((pairs * 0x0001000100010001) >> 48);
}

export function update(p: usize, end: usize, a: u32, b: u32): u64 {
  if (HAND == 4) {
    const mask: u64 = 0x00ff00ff00ff00ff, ones: u64 = 0x0001000100010001;
    while (p < end && end-p >= 8) {
      const word = load<u64>(p), even = word & mask;
      const pairs = even + ((word >> 8) & mask);
      b += (a << 3) + u32((even * ones + pairs * 0x0007000500030001) >> 48);
      a += u32((pairs * ones) >> 48);
      p += 8;
    }
  } else if (HAND) {
    let sums = i32x4.splat(0), weighted = i32x4.splat(0), previous = i32x4.splat(0);
    let gpSum: u32 = 0, gpPrior: u32 = 0;
    const start = p;
    while (p < end && end - p >= 16) {
      const v = v128.load(p);
      const pairs = i16x8.extadd_pairwise_i8x16_u(v);
      if (HAND == 2) {
        gpPrior += gpSum;
        gpSum += packedSum(load<u64>(p)) + packedSum(load<u64>(p,8));
      } else {
        previous = i32x4.add(previous, sums);
        sums = i32x4.add(sums, i32x4.extadd_pairwise_i16x8_u(pairs));
      }
      if (HAND == 3) {
        const even = v128.and(v, i16x8.splat(255));
        weighted = i32x4.add(weighted, i32x4.add(
          i32x4.dot_i16x8_s(pairs, i16x8(15,13,11,9,7,5,3,1)),
          i32x4.extadd_pairwise_i16x8_u(even)));
      } else {
        const lo = i16x8.extend_low_i8x16_u(v), hi = i16x8.extend_high_i8x16_u(v);
        weighted = i32x4.add(weighted, i32x4.add(
          i32x4.dot_i16x8_s(lo, i16x8(16,15,14,13,12,11,10,9)),
          i32x4.dot_i16x8_s(hi, i16x8(8,7,6,5,4,3,2,1))));
      }
      p += 16;
    }
    if (HAND == 2) {
      b += u32(p-start)*a + horizontal(weighted) + (gpPrior << 4);
      a += gpSum;
    } else {
      b += u32(p-start)*a + horizontal(i32x4.add(weighted, i32x4.shl(previous,4)));
      a += horizontal(sums);
    }
  }
  for (; p < end; ++p) {
    a += load<u8>(p);
    b += a;
  }
  return (u64(b) << 32) | a;
}

export function encode(dst: usize, input: usize, n: u32): u32 {
  const start = dst;
  store<u16>(dst, 0x0178); dst += 2;
  let a: u32 = 1, b: u32 = 0, left = n;
  do {
    const size: u32 = min<u32>(left, 65535);
    store<u8>(dst, u8(left == size));
    store<u16>(dst, u16(size), 1);
    store<u16>(dst, u16(~size), 3);
    dst += 5;
    if (isDefined(AS_SIMD_ADLER_BULK_COPY)) {
      memory.copy(dst, input, size);
    } else {
      let i: u32 = 0;
      while (size - i >= 16) {
        v128.store(dst+i, v128.load(input+i));
        i += 16;
      }
      for (; i < size; ++i) store<u8>(dst+i, load<u8>(input+i));
    }
    let consumed: u32 = 0;
    while (consumed < size) {
      const len = min<u32>(size-consumed, 5552);
      const pair = update(input+consumed, input+consumed+len, a,b);
      a = u32(pair) % 65521;
      b = u32(pair >> 32) % 65521;
      consumed += len;
    }
    dst += size; input += size; left -= size;
  } while (left);
  store<u32>(dst, bswap((b << 16) | a));
  return u32(dst + 4 - start);
}
