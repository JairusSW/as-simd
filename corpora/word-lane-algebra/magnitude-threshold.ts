export function byteNonzero(dst: usize, src: usize): void {
  v128.store(dst, i8x16.gt_u(i8x16.abs(v128.load(src)), i8x16.splat(0)));
}

export function byteMinimum(dst: usize, src: usize): void {
  v128.store(dst, i8x16.lt_u(i8x16.splat(127), i8x16.abs(v128.load(src))));
}

export function signedMinimum(dst: usize, src: usize): void {
  v128.store(dst, i16x8.lt_s(i16x8.abs(v128.load(src)), i16x8.splat(0)));
}

export function halfwordNonMinimum(dst: usize, src: usize): void {
  v128.store(dst, i16x8.ne(i16x8.splat(-32768), i16x8.abs(v128.load(src))));
}

export function pcmClip(dst: usize, src: usize): void {
  v128.store(dst, i16x8.gt_u(i16x8.abs(v128.load(src)), i16x8.splat(32766)));
}

export function byteInRange(dst: usize, src: usize): void {
  v128.store(dst, v128.ge<u8>(v128.splat<u8>(85), v128.abs<i8>(v128.load(src))));
}

export function halfwordInRange(dst: usize, src: usize): void {
  v128.store(dst, v128.lt<u16>(v128.abs<i16>(v128.load(src)), v128.splat<u16>(16385)));
}
