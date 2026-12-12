// The caller supplies the row margin for the shifted accesses.
const PITCH: usize = 256;

@inline function extremum<T, Min>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 2) return i16x8.max_s(a, b);
  return isBoolean<Min>() ? i8x16.min_u(a, b) : i8x16.max_u(a, b);
}

@inline function column<T, Min>(top: usize, middle: usize, bottom: usize, offset: u32): v128 {
  return extremum<T, Min>(
    extremum<T, Min>(v128.load(top + offset), v128.load(middle + offset)), v128.load(bottom + offset),
  );
}

@inline function handWindow<T, Min>(a: v128, b: v128): v128 {
  let one: v128, two: v128;
  if (sizeof<T>() == 2) {
    one = i16x8.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8);
    two = i16x8.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9);
  } else {
    one = i8x16.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
    two = i8x16.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17);
  }
  return extremum<T, Min>(extremum<T, Min>(a, one), two);
}

@inline function three<T, Min>(a: usize, b: usize, c: usize): v128 {
  const first = extremum<T, Min>(extremum<T, Min>(v128.load(a), v128.load(b)), v128.load(c));
  const second = extremum<T, Min>(
    extremum<T, Min>(v128.load(a, sizeof<T>()), v128.load(b, sizeof<T>())), v128.load(c, sizeof<T>()),
  );
  const third = extremum<T, Min>(
    extremum<T, Min>(v128.load(a, 2 * sizeof<T>()), v128.load(b, 2 * sizeof<T>())), v128.load(c, 2 * sizeof<T>()),
  );
  return extremum<T, Min>(extremum<T, Min>(first, second), third);
}

@inline function filter<T, Min>(dst: usize, top: usize, blocks: u32): void {
  let middle = top + PITCH, bottom = top + 2 * PITCH;
  if (HAND && blocks >= 5) {
    const span = <u64>blocks * 16;
    const limit = <u64>memory.size() << 16;
    const end = <u64>top + 2 * PITCH + span + 2 * sizeof<T>();
    if (end <= limit && <u64>dst + span <= limit && (dst <= top || dst >= end)) {
      let current = column<T, Min>(top, middle, bottom, 0);
      while (blocks > 4) {
        const a = column<T, Min>(top, middle, bottom, 16);
        const b = column<T, Min>(top, middle, bottom, 32);
        const c = column<T, Min>(top, middle, bottom, 48);
        const d = column<T, Min>(top, middle, bottom, 64);
        v128.store(dst, handWindow<T, Min>(current, a));
        v128.store(dst, handWindow<T, Min>(a, b), 16);
        v128.store(dst, handWindow<T, Min>(b, c), 32);
        v128.store(dst, handWindow<T, Min>(c, d), 48);
        current = d;
        top += 64;
        middle += 64;
        bottom += 64;
        dst += 64;
        blocks -= 4;
      }
    }
  }
  while (blocks--) {
    v128.store(dst, three<T, Min>(top, middle, bottom));
    top += 16;
    middle += 16;
    bottom += 16;
    dst += 16;
  }
}

export function dilate3x3(dst: usize, src: usize, blocks: u32): void {
  filter<u8, i32>(dst, src, blocks);
}

export function erode3x3(dst: usize, src: usize, blocks: u32): void {
  filter<u8, bool>(dst, src, blocks);
}

export function signedPeak3x3(dst: usize, src: usize, blocks: u32): void {
  filter<i16, i32>(dst, src, blocks);
}
