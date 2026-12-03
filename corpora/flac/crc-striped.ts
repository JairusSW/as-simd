// Eight independent polynomial residues consume eight consecutive 32-bit
// words per group. Each lane advances 256 bits between its input words.
@inline function reduce(x: u32): u32 {
  const hi = x >> 15;
  return (x & 0x7fff) ^ hi ^ (hi << 1);
}
@inline function vectorReduce(x: v128): v128 {
  const hi = i32x4.shr_u(x, 15);
  return v128.xor(v128.and(x, i32x4.splat(0x7fff)), v128.xor(hi, i32x4.shl(hi, 1)));
}
@inline function packedReduce(x: u64): u64 {
  const hi = (x >> 15) & 0x0001ffff0001ffff;
  return (x & 0x00007fff00007fff) ^ hi ^ (hi << 1);
}
@inline function vectorStep(state: v128, word: v128): v128 {
  return vectorReduce(vectorReduce(v128.xor(word, v128.xor(i32x4.shl(state,4),i32x4.shl(state,1)))));
}
@inline function packedStep(state: u64, word: u64): u64 {
  return packedReduce(packedReduce(word ^ (state << 4) ^ (state << 1)));
}
@inline function words(p: usize): v128 {
  const x = v128.load(p);
  return i8x16.shuffle(x,x,3,2,1,0,7,6,5,4,11,10,9,8,15,14,13,12);
}
@inline function merge(a: u32, b: u32): u32 {
  // x^32 = x^4 + x^2 modulo x^15 + x + 1.
  return reduce((a << 4) ^ (a << 2)) ^ b;
}
export function stripedChecksum(p: usize, end: usize): u16 {
  let a = i32x4.splat(0), b = i32x4.splat(0), vectorParity = i32x4.splat(0);
  let a0: u64 = 0, a1: u64 = 0, b0: u64 = 0, b1: u64 = 0, packedParity: u64 = 0;
  while (end - p >= 32) {
    if (GP == 2) {
      const x = bswap<u64>(load<u64>(p)), y = bswap<u64>(load<u64>(p,8));
      a0 = packedStep(a0,x); a1 = packedStep(a1,y); packedParity ^= x ^ y;
    } else {
      const x = words(p); a = vectorStep(a,x); vectorParity = v128.xor(vectorParity,x);
    }
    if (GP >= 1) {
      const x = bswap<u64>(load<u64>(p,16)), y = bswap<u64>(load<u64>(p,24));
      b0 = packedStep(b0,x); b1 = packedStep(b1,y); packedParity ^= x ^ y;
    } else {
      const x = words(p+16); b = vectorStep(b,x); vectorParity = v128.xor(vectorParity,x);
    }
    p += 32;
  }
  let r: u32 = 0;
  if (GP == 2) {
    r = merge(u32(a0 >> 32),u32(a0)); r = merge(merge(r,u32(a1 >> 32)),u32(a1));
  } else {
    r = merge(i32x4.extract_lane(a,0),i32x4.extract_lane(a,1));
    r = merge(merge(r,i32x4.extract_lane(a,2)),i32x4.extract_lane(a,3));
  }
  if (GP >= 1) {
    r = merge(merge(r,u32(b0 >> 32)),u32(b0)); r = merge(merge(r,u32(b1 >> 32)),u32(b1));
  } else {
    r = merge(merge(r,i32x4.extract_lane(b,0)),i32x4.extract_lane(b,1));
    r = merge(merge(r,i32x4.extract_lane(b,2)),i32x4.extract_lane(b,3));
  }
  r = reduce((r << 2) ^ (r << 1));
  const parity = packedParity ^ u64(i64x2.extract_lane(vectorParity,0)) ^ u64(i64x2.extract_lane(vectorParity,1));
  let crc = r ^ ((0 - u32(popcnt(parity ^ u64(r)) & 1)) & 0x8003);
  while (p < end) {
    crc ^= u32(load<u8>(p++)) << 8;
    for (let j = 0; j < 8; j++) crc = (crc << 1) ^ ((crc & 0x8000) ? 0x8005 : 0);
  }
  return u16(crc);
}
