import { substitute as circuit } from "./circuit";
import { substitute as lookup } from "./hand";

export function presentSubstitution(dst: usize, src: usize, n: u32): void {
  while (n--) {
    const input = v128.load(src);
    v128.store(dst, HAND_LOOKUP ? lookup(input) : circuit(input));
    src += 16;
    dst += 16;
  }
}
