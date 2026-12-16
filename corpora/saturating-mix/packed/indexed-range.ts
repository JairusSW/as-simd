export function mixBytes(dst: usize, src: usize, mix: usize, first: usize, end: usize): void {
  for (let pos: usize = first; pos < end; pos += 16) {
    const left = v128.load(src + pos);
    const right = v128.load(mix + pos);
    v128.store(dst + pos, i8x16.add_sat_s(left, right));
  }
}

export function differenceRange(dst: usize, src: usize, mix: usize, first: i32, end: i32): void {
  for (let pos: i32 = first; pos < end; ++pos) {
    const offset = usize(pos) << 4;
    const left = v128.load(src + offset);
    const right = v128.load(mix + offset);
    v128.store(dst + offset, i16x8.sub_sat_s(left, right));
  }
}

export function mixImplicit(dst: usize, src: usize, mix: usize, end: i32): void {
  for (let pos = 0; pos < end; ++pos) {
    const offset = usize(pos) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(src + offset), v128.load(mix + offset)));
  }
}
