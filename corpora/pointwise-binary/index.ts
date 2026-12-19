// Independent pointwise SIMD operations with the same pointer layout.
// Each export is ordinary AssemblyScript source, suitable for direct asc builds.

export function add_i8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.add(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function sub_i8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.sub(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function add_i16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.add(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function sub_i16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function add_i32(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.add(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function sub_i32(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.sub(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function add_sat_i8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.add_sat_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function sub_sat_i8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.sub_sat_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function add_sat_u8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.add_sat_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function sub_sat_u8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.sub_sat_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function add_sat_i16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.add_sat_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function sub_sat_i16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub_sat_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function add_sat_u16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.add_sat_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function sub_sat_u16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub_sat_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function avgr_u8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.avgr_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function avgr_u16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.avgr_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function min_i8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.min_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function max_i8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.max_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function min_u8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.min_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function max_u8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.max_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function min_i16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.min_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function max_i16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.max_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function min_u16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.min_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function max_u16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.max_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function andnot(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.andnot(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function xor(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
