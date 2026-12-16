import { sumThresholdMask } from "../../assembly/v128/word-memory";

@inline function classify<T, Subtract, Invert, Count>(
  dst: usize, a: usize, b: usize, blocks: usize, wideBias: u64,
): void {
  const repeat: u64 = sizeof<T>() == 1 ? 0x0001000100010001 : 0x0000000100000001;
  for (let i: usize = 0; i < blocks; ++i) {
    // Touch the high half first, as in a bounds-checked full vector load.
    const xHi = load<u64>(a + 16 * i, 8);
    const xLo = load<u64>(a + 16 * i);
    const yHi = load<u64>(b + 16 * i, 8);
    const yLo = load<u64>(b + 16 * i);
    const result = sumThresholdMask<T, Subtract, Invert, Count>(xLo, xHi, yLo, yHi, repeat * wideBias);
    store<u16>(dst + 2 * i, u16(result));
  }
}

export function lumaMidpoint(dst: usize, a: usize, b: usize, blocks: usize): void {
  classify<u8, i32, i32, i32>(dst, a, b, blocks, 0x7fff - 2 * 127);
}

export function lumaHighlights(dst: usize, a: usize, b: usize, blocks: usize): void {
  classify<u8, i32, i32, i32>(dst, a, b, blocks, 0x7fff - 2 * 200);
}

export function depthShadows(dst: usize, a: usize, b: usize, blocks: usize): void {
  classify<u16, i32, bool, i32>(dst, a, b, blocks, 0x7fffffff - 2 * 12287);
}

export function activeOverlay(dst: usize, a: usize, b: usize, blocks: usize): void {
  classify<u8, i32, i32, i32>(dst, a, b, blocks, 0x7fff);
}

export function lumaResidual(dst: usize, a: usize, b: usize, blocks: usize): void {
  classify<u8, bool, bool, i32>(dst, a, b, blocks, 0x7fff - 255 - 23);
}

export function pcmMixActivity(dst: usize, a: usize, b: usize, blocks: usize): void {
  classify<i16, i32, i32, bool>(dst, a, b, blocks, 0x7fffffff - 65536 - 8191);
}

export function pcmResidualNegative(dst: usize, a: usize, b: usize, blocks: usize): void {
  classify<i16, bool, bool, i32>(dst, a, b, blocks, 0x7fffffff - 65535 + 1);
}

export function pcm8MixNegative(dst: usize, a: usize, b: usize, blocks: usize): void {
  classify<i8, i32, bool, i32>(dst, a, b, blocks, 0x7fff - 256 + 1);
}
