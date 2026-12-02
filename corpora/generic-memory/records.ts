import { move } from "./move";

// Reverse the order of records in each four-record group during transfer.
// Overlap is observable in the order of the individual moves.
export function reverseGroups(dst: usize, src: usize, blocks: u32): void {
  while (blocks >= 4) {
    move<v128>(dst, src + 48);
    move<v128>(dst + 16, src + 32);
    move<v128>(dst + 32, src + 16);
    move<v128>(dst + 48, src);
    dst += 64;
    src += 64;
    blocks -= 4;
  }
  while (blocks--) {
    move<v128>(dst, src);
    dst += 16;
    src += 16;
  }
}
