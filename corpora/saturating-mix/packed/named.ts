export function namedMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const right = v128.load(b);
    const left = v128.load(a);
    const mixed = i16x8.add_sat_s(left, right);
    v128.store(dst, mixed);
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function inPlaceDifference(dst: usize, unused: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(dst);
    const right = v128.load(b);
    v128.store(dst, i16x8.sub_sat_s(left, right));
    dst += 16;
    b += 16;
  }
}

export function mixWithUnusedLoad(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const unused = v128.load(a + 32);
    const left = v128.load(a);
    const right = v128.load(b);
    v128.store(dst, i16x8.add_sat_s(left, right));
    dst += 16;
    a += 16;
    b += 16;
  }
}
