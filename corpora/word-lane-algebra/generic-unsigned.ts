// A bytewise residual stream for a reversible delta filter.
export function genericByteDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.sub<u8>(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function genericPCMResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.sub<u16>(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function genericTagMask(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.eq<u32>(v128.load(a), v128.splat<u32>(0xffffffff)));
    dst += 16;
    a += 16;
  }
}

@inline function digest(x: u64): u64 {
  let value = (x ^ (x >> 33)) * 0xff51afd7ed558ccd;
  value = (value ^ (value >> 33)) * 0xc4ceb9fe1a85ec53;
  return value ^ (value >> 33);
}

export function genericFingerprint(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && u64(dst) + u64(blocks) * 16 <= (u64(memory.size()) << 16)) {
    while (blocks--) {
      const lo = load<u64>(a), hi = load<u64>(a, 8);
      store<u64>(dst, digest(lo));
      store<u64>(dst, digest(hi), 8);
      dst += 16;
      a += 16;
    }
    return;
  }
  while (blocks--) {
    let value = v128.load(a);
    value = v128.mul<u64>(v128.xor(value, v128.shr<u64>(value, 33)), v128.splat<u64>(0xff51afd7ed558ccd));
    value = v128.mul<u64>(v128.xor(value, v128.shr<u64>(value, 33)), v128.splat<u64>(0xc4ceb9fe1a85ec53));
    v128.store(dst, v128.xor(value, v128.shr<u64>(value, 33)));
    dst += 16;
    a += 16;
  }
}
