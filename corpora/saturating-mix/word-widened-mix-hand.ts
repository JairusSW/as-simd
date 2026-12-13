import { lane, saturatingSigned, saturatingAddUnsigned, saturatingSubtractUnsigned, write } from "../../assembly/v128/word-memory";

@inline function mix<T, Subtract>(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = load<u64>(a), xHi = load<u64>(a, 8);
    const y = load<u64>(b), yHi = load<u64>(b, 8);
    const lo = isSigned<T>() ? saturatingSigned<T, Subtract, i32>(x, xHi, y, yHi)
      : isBoolean<Subtract>() ? saturatingSubtractUnsigned<T>(x, xHi, y, yHi)
      : saturatingAddUnsigned<T>(x, xHi, y, yHi);
    write(dst, lo, lane.take_hi());
    dst += 16; a += 16; b += 16;
  }
}

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  mix<i16, i32>(dst, a, b, blocks);
}

export function pcmSubtractClipped(dst: usize, a: usize, b: usize, blocks: u32): void {
  mix<i16, bool>(dst, a, b, blocks);
}

export function overlayLuma(dst: usize, a: usize, b: usize, blocks: u32): void {
  mix<u8, i32>(dst, a, b, blocks);
}

export function subtractLuma(dst: usize, a: usize, b: usize, blocks: u32): void {
  mix<u8, bool>(dst, a, b, blocks);
}
