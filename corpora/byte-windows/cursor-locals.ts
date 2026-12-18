export { parity } from "./index";

export function maximum(dst: usize, src: usize, blocks: u32): void {
  let input = src;
  let output = dst;
  while (blocks--) {
    const first = v128.load(input);
    const second = v128.load(input, 1);
    const third = v128.load(input, 2);
    const pair = i8x16.max_u(first, third);
    const result = i8x16.max_u(second, pair);
    v128.store(output, result);
    input += 16;
    output += 16;
  }
}

export function minimum(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const first = v128.load(src);
    const middle = v128.load(src, 1);
    const last = v128.load(src, 2);
    const pair = i8x16.min_u(last, middle);
    v128.store(dst, i8x16.min_u(first, pair));
    dst += 16;
    src += 16;
  }
}
