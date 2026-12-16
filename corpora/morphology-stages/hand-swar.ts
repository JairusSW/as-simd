import { borrowExtremum, write } from "../../assembly/v128/word-memory";

@inline function open<T>(a: u64, b: u64, c: u64, d: u64, e: u64): u64 {
  const left = borrowExtremum<T, i32, bool>(c, borrowExtremum<T, bool, bool>(a, d));
  const right = borrowExtremum<T, bool, bool>(b, borrowExtremum<T, i32, bool>(d, e));
  return borrowExtremum<T, i32, bool>(left, right);
}

@inline function close<T>(a: u64, b: u64, c: u64, d: u64, e: u64): u64 {
  const left = borrowExtremum<T, bool, bool>(c, borrowExtremum<T, i32, bool>(a, d));
  const right = borrowExtremum<T, i32, bool>(b, borrowExtremum<T, bool, bool>(d, e));
  return borrowExtremum<T, bool, bool>(left, right);
}

export function openByte(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const low = open<u8>(
      load<u64>(src, 0), load<u64>(src, 1), load<u64>(src, 2), load<u64>(src, 3), load<u64>(src, 4),
    );
    const high = open<u8>(
      load<u64>(src, 8), load<u64>(src, 9), load<u64>(src, 10), load<u64>(src, 11), load<u64>(src, 12),
    );
    write(dst, low, high);
    dst += 16;
    src += 16;
  }
}

export function closePixelChannel(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const low = close<u8>(
      load<u64>(src, 0), load<u64>(src, 4), load<u64>(src, 8), load<u64>(src, 12), load<u64>(src, 16),
    );
    const high = close<u8>(
      load<u64>(src, 8), load<u64>(src, 12), load<u64>(src, 16), load<u64>(src, 20), load<u64>(src, 24),
    );
    write(dst, low, high);
    dst += 16;
    src += 16;
  }
}

export function openHeight(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const low = open<i16>(
      load<u64>(src, 0), load<u64>(src, 2), load<u64>(src, 4), load<u64>(src, 6), load<u64>(src, 8),
    );
    const high = open<i16>(
      load<u64>(src, 8), load<u64>(src, 10), load<u64>(src, 12), load<u64>(src, 14), load<u64>(src, 16),
    );
    write(dst, low, high);
    dst += 16;
    src += 16;
  }
}

export function closeDepth(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const low = close<u32>(
      load<u64>(src, 0), load<u64>(src, 4), load<u64>(src, 8), load<u64>(src, 12), load<u64>(src, 16),
    );
    const high = close<u32>(
      load<u64>(src, 8), load<u64>(src, 12), load<u64>(src, 16), load<u64>(src, 20), load<u64>(src, 24),
    );
    write(dst, low, high);
    dst += 16;
    src += 16;
  }
}
