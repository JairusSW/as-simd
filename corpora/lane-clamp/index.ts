// Clamp byte levels, PCM samples, and fixed-point coordinates lane by lane.
@inline
function clamp<T>(value: v128, low: v128, high: v128): v128 {
  if (HAND) return v128.min<T>(v128.max<T>(value, low), high);
  const raised = v128.bitselect(value, low, v128.gt<T>(value, low));
  return v128.bitselect(high, raised, v128.gt<T>(raised, high));
}

@inline
function plane<T>(dst: usize, src: usize, blocks: u32, low: T, high: T): void {
  const floor = v128.splat<T>(low), ceiling = v128.splat<T>(high);
  while (blocks--) {
    v128.store(dst, clamp<T>(v128.load(src), floor, ceiling));
    dst += 16;
    src += 16;
  }
}
export function videoLevels(dst: usize, src: usize, blocks: u32): void {
  plane<u8>(dst, src, blocks, 16, 235);
}
export function pcmLimiter(dst: usize, src: usize, blocks: u32): void {
  plane<i16>(dst, src, blocks, -18000, 18000);
}
export function coordinates(dst: usize, src: usize, blocks: u32): void {
  plane<i32>(dst, src, blocks, -1000000, 1000000);
}
