@inline function splitBytes(left: usize, right: usize, a: usize, b: usize, n: u32, rightFirst: bool): void {
  const mask = i16x8.splat(255);
  while (n--) {
    const first = v128.load(a), second = v128.load(b);
    const even = i8x16.narrow_i16x8_u(v128.and(first, mask), v128.and(second, mask));
    const odd = i8x16.narrow_i16x8_u(i16x8.shr_u(first, 8), i16x8.shr_u(second, 8));
    if (rightFirst) {
      v128.store(right, odd);
      v128.store(left, even);
    } else {
      v128.store(left, even);
      v128.store(right, odd);
    }
    left += 16; right += 16; a += 16; b += 16;
  }
}

@inline function splitHalfwords(left: usize, right: usize, a: usize, b: usize, n: u32, rightFirst: bool): void {
  const mask = i32x4.splat(65535);
  while (n--) {
    const first = rightFirst ? v128.load(a, 16) : v128.load(a);
    const second = rightFirst ? v128.load(b) : v128.load(b, 16);
    const even = i16x8.narrow_i32x4_u(v128.and(first, mask), v128.and(second, mask));
    const odd = i16x8.narrow_i32x4_u(i32x4.shr_u(first, 16), i32x4.shr_u(second, 16));
    if (rightFirst) {
      v128.store(right, odd);
      v128.store(left, even);
    } else {
      v128.store(left, even);
      v128.store(right, odd);
    }
    left += 16; right += 16; a += 16; b += 16;
  }
}

export function splitByteStereo(left: usize, right: usize, a: usize, b: usize, n: u32): void {
  splitBytes(left, right, a, b, n, false);
}

export function splitByteStereoRightFirst(left: usize, right: usize, a: usize, b: usize, n: u32): void {
  splitBytes(left, right, a, b, n, true);
}

export function splitHalfwordStereo(left: usize, right: usize, a: usize, b: usize, n: u32): void {
  splitHalfwords(left, right, a, b, n, false);
}

export function splitHalfwordStereoRightFirst(left: usize, right: usize, a: usize, b: usize, n: u32): void {
  splitHalfwords(left, right, a, b, n, true);
}
