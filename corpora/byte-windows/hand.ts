import { byteExtremum, remember, remember_i8x16_high, write } from "../../assembly/v128/word-memory";

@inline function combine<T>(first: u64, middle: u64, last: u64): u64 {
  if (isBoolean<T>()) return byteExtremum<bool>(byteExtremum<bool>(first, middle), last);
  if (sizeof<T>() == 2) return byteExtremum<i32>(byteExtremum<i32>(first, middle), last);
  return first ^ middle ^ last;
}

@inline function run<T>(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const limit = u64(memory.size()) << 16;
    if (!ASC_FEATURE_THREADS && limit >= 18 && u64(src) <= limit - 18) {
      const lo = load<u64>(src);
      const hi = load<u64>(src, 8);
      const end = load<u64>(src, 10);
      const midLo = (lo >> 8) | (hi << 56);
      const midHi = (hi >> 8) | ((end >> 48) << 56);
      const endLo = (lo >> 16) | (hi << 48);
      const outLo = combine<T>(lo, midLo, endLo);
      const outHi = combine<T>(hi, midHi, end);
      if (isBoolean<T>() || sizeof<T>() == 2) remember_i8x16_high(outHi);
      remember(outHi);
      write(dst, outLo, outHi);
    } else if (isBoolean<T>()) {
      v128.store(dst, i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    } else if (sizeof<T>() == 2) {
      v128.store(dst, i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    } else {
      v128.store(dst, v128.xor(v128.xor(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    }
    dst += 16;
    src += 16;
  }
}

export function maximum(dst: usize, src: usize, blocks: u32): void {
  run<bool>(dst, src, blocks);
}

export function minimum(dst: usize, src: usize, blocks: u32): void {
  run<i16>(dst, src, blocks);
}

export function parity(dst: usize, src: usize, blocks: u32): void {
  run<i32>(dst, src, blocks);
}
