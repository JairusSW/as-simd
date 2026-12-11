@inline function write(dst: usize, a: usize, b: usize, kind: i32): void {
  if (kind == 0) {
    v128.store(dst, v128.xor(v128.xor(v128.load(a), v128.load(b)), v128.load(dst)));
  } else if (kind == 1) {
    v128.store(dst, v128.andnot(v128.xor(v128.load(a), v128.load(b)), v128.load(dst)));
  } else {
    v128.store(dst, v128.andnot(v128.load(dst), v128.or(v128.load(a), v128.load(b))));
  }
}

@inline function apply(dst: usize, a: usize, b: usize, blocks: u32, kind: i32): void {
  while (blocks >= 4) {
    write(dst, a, b, kind);
    write(dst + 16, a + 16, b + 16, kind);
    write(dst + 32, a + 32, b + 32, kind);
    write(dst + 48, a + 48, b + 48, kind);
    dst += 64;
    a += 64;
    b += 64;
    blocks -= 4;
  }
  while (blocks--) {
    write(dst, a, b, kind);
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 0);
}

export function maskedDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 1);
}

export function bitmapClear(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 2);
}
