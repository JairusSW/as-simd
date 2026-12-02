// Keep one vector operation per iteration. The chunk bound guarantees that
// pointer equality can only signal the end after every block was processed.
@inline function write(kind: i32, dst: usize, a: usize, b: usize): void {
  const x = v128.load(a);
  let value: v128;
  if (kind == 0) value = i16x8.add_sat_s(x, v128.load(b));
  else if (kind == 1) value = i16x8.sub(x, v128.load(b));
  else if (kind == 2) value = i8x16.avgr_u(x, v128.load(b));
  else if (kind == 3) value = i8x16.max_u(i8x16.max_u(x, v128.load(a, 1)), v128.load(a, 2));
  else if (kind == 4) value = v128.andnot(x, v128.load(b));
  else value = v128.xor(v128.xor(x, v128.load(b)), v128.load(dst));
  v128.store(dst, value);
}

@inline function run(kind: i32, dst: usize, a: usize, b: usize, count: u32): void {
  const da = a - dst, db = b - dst;
  while (count) {
    const n = min<u32>(count, 0x0fffffff);
    const stop = dst + (n << 4);
    do {
      if (RELATIVE) write(kind, dst, dst + da, dst + db);
      else {
        write(kind, dst, a, b);
        a += 16;
        b += 16;
      }
      dst += 16;
    } while (dst != stop);
    count -= n;
  }
}

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(0, dst, a, b, blocks);
}
export function pcmResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(1, dst, a, b, blocks);
}
export function lumaBlend(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(2, dst, a, b, blocks);
}
export function morphologyHorizontalMax(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(3, dst, a, b, blocks);
}
export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(4, dst, a, b, blocks);
}
export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(5, dst, a, b, blocks);
}
