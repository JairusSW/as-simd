@inline function rounded<T>(a: u64, b: u64): u64 {
  const low: u64 = sizeof<T>() == 1 ? 0xfefefefefefefefe : 0xfffefffefffefffe;
  const bias: u64 = !isSigned<T>() ? 0 : sizeof<T>() == 1 ? 0x8080808080808080 : 0x8000800080008000;
  return (((a ^ bias) | (b ^ bias)) - (((a ^ b) & low) >> 1)) ^ bias;
}

@inline function midpoint<T>(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset: usize = 16 * i;
    const xLo = load<u64>(a + offset);
    const xHi = load<u64>(a + offset, 8);
    const yLo = load<u64>(b + offset);
    const yHi = load<u64>(b + offset, 8);
    store<u64>(dst + offset, rounded<T>(xHi, yHi), 8);
    store<u64>(dst + offset, rounded<T>(xLo, yLo));
  }
}

export function blend8(dst: usize, a: usize, b: usize, blocks: usize): void { midpoint<u8>(dst, a, b, blocks); }
export function blend16(dst: usize, a: usize, b: usize, blocks: usize): void { midpoint<u16>(dst, a, b, blocks); }
export function pcmMidpoint8(dst: usize, a: usize, b: usize, blocks: usize): void { midpoint<i8>(dst, a, b, blocks); }
export function pcmMidpoint16(dst: usize, a: usize, b: usize, blocks: usize): void { midpoint<i16>(dst, a, b, blocks); }
