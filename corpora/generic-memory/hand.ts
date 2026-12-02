
@inline function move(dst: usize, src: usize): void {
  const lo = load<u64>(src),
    hi = load<u64>(src, 8);
  store<u64>(dst, hi, 8);
  store<u64>(dst, lo);
}

// Reverse the order of records in each four-record group during transfer.
// Overlap is observable in the order of the individual moves.
export function reverseGroups(dst: usize, src: usize, blocks: u32): void {
  while (blocks >= 4) {
    move(dst, src + 48);
    move(dst + 16, src + 32);
    move(dst + 32, src + 16);
    move(dst + 48, src);
    dst += 64;
    src += 64;
    blocks -= 4;
  }
  while (blocks--) {
    move(dst, src);
    dst += 16;
    src += 16;
  }
}
