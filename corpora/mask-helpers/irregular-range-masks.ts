@inline function lumaWindow(x: v128): i32 {
  return i8x16.bitmask(v128.and(
    i8x16.lt_u(i8x16.splat(15), x), i8x16.le_u(x, i8x16.splat(-47)),
  ));
}

@inline function sampleWindow(x: v128): i32 {
  return i16x8.bitmask(v128.and(
    i16x8.gt_u(x, i16x8.splat(30000)), i16x8.le_u(x, i16x8.splat(-30536)),
  ));
}

@inline function wordWindow(x: v128): i32 {
  return i32x4.bitmask(v128.and(
    i32x4.gt_u(x, i32x4.splat(0x7ffff010)), i32x4.lt_u(x, i32x4.splat(-0x7fff8ffc)),
  ));
}

export function lumaWindowBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++, src += 16) count += popcnt<u32>(lumaWindow(v128.load(src)));
  return count;
}

export function sampleWindowBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++, src += 16) count += popcnt<u32>(sampleWindow(v128.load(src)));
  return count;
}

export function wordWindowBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++, src += 16) count += popcnt<u32>(wordWindow(v128.load(src)));
  return count;
}
