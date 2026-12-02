import { substitute as circuit } from "./circuit";
import { substitute as lookup } from "./hand";

// Exchange two groups of bits in each independent 64-bit state.
@inline function swap(x: v128, distance: i32, mask: u64): v128 {
  const delta = v128.and(v128.xor(x, i64x2.shr_u(x, distance)), i64x2.splat(mask));
  return v128.xor(x, v128.xor(delta, i64x2.shl(delta, distance)));
}
@inline function permute(x: v128): v128 {
  x = swap(x, 3, 0x0a0a0a0a0a0a0a0a);
  x = swap(x, 6, 0x00cc00cc00cc00cc);
  x = swap(x, 12, 0x0000f0f00000f0f0);
  if (isDefined(HAND_SHUFFLE) && HAND_SHUFFLE) {
    return i8x16.shuffle(x, x, 0, 4, 2, 6, 1, 5, 3, 7, 8, 12, 10, 14, 9, 13, 11, 15);
  }
  return swap(x, 24, 0x00000000ff00ff00);
}

// keys points to 32 expanded round keys. Each SIMD lane encrypts one block.
export function encrypt(dst: usize, src: usize, keys: usize, pairs: u32): void {
  while (pairs--) {
    let state = v128.load(src);
    for (let round = 0; round < 31; round++) {
      state = v128.xor(state, v128.load64_splat(keys + (usize(round) << 3)));
      state = HAND_LOOKUP ? lookup(state) : circuit(state);
      state = permute(state);
    }
    v128.store(dst, v128.xor(state, v128.load64_splat(keys + 248)));
    src += 16;
    dst += 16;
  }
}
