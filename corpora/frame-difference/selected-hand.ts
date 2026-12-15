export { residualU8, residualI8, residualU16, residualI16 } from "./swar-hand";

@inline function distance<T>(a: T, b: T): u32 {
  return a < b ? u32(b) - u32(a) : u32(a) - u32(b);
}

@inline function plane<T>(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x0 = load<T>(a + offset), x1 = load<T>(a + offset, 4);
    const x2 = load<T>(a + offset, 8), x3 = load<T>(a + offset, 12);
    const y0 = load<T>(b + offset), y1 = load<T>(b + offset, 4);
    const y2 = load<T>(b + offset, 8), y3 = load<T>(b + offset, 12);
    store<u32>(dst + offset, distance<T>(x3, y3), 12);
    store<u32>(dst + offset, distance<T>(x2, y2), 8);
    store<u32>(dst + offset, distance<T>(x1, y1), 4);
    store<u32>(dst + offset, distance<T>(x0, y0));
  }
}

export function residualU32(dst: usize, a: usize, b: usize, blocks: usize): void { plane<u32>(dst, a, b, blocks); }
export function residualI32(dst: usize, a: usize, b: usize, blocks: usize): void { plane<i32>(dst, a, b, blocks); }
