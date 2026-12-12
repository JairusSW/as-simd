@inline function storeAbs<T>(dst: usize, src: usize): void {
  v128.store(dst, v128.abs<T>(v128.load(src)));
}

@inline function magnitude<T>(dst: usize, src: usize, blocks: u32): void {
  while (blocks >= 4) {
    storeAbs<T>(dst, src);
    storeAbs<T>(dst + 16, src + 16);
    storeAbs<T>(dst + 32, src + 32);
    storeAbs<T>(dst + 48, src + 48);
    dst += 64;
    src += 64;
    blocks -= 4;
  }
  while (blocks--) {
    storeAbs<T>(dst, src);
    dst += 16;
    src += 16;
  }
}

export function pcmMagnitude(dst: usize, src: usize, unused: usize, blocks: u32): void {
  magnitude<i16>(dst, src, blocks);
}

export function residualMagnitude(dst: usize, src: usize, unused: usize, blocks: u32): void {
  magnitude<i32>(dst, src, blocks);
}

export function wideMagnitude(dst: usize, src: usize, unused: usize, blocks: u32): void {
  magnitude<i64>(dst, src, blocks);
}
