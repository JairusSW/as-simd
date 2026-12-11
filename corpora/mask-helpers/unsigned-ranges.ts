// Count full SIMD blocks inside an unsigned luminance, sample, or word window.
function lumaWindow(x: v128): bool {
  if (HAND_RANGE) return i8x16.all_true(i8x16.lt_s(i8x16.add(x, i8x16.splat(32)), i8x16.splat(0)));
  return i8x16.all_true(v128.and(i8x16.ge_u(x, i8x16.splat(96)), i8x16.le_u(x, i8x16.splat(-33))));
}

function sampleWindow(x: v128): bool {
  if (HAND_RANGE) return i16x8.all_true(i16x8.lt_s(i16x8.add(x, i16x8.splat(512)), i16x8.splat(-31744)));
  return i16x8.all_true(v128.and(i16x8.ge_u(x, i16x8.splat(32256)), i16x8.le_u(x, i16x8.splat(-32257))));
}

function wordWindow(x: v128): bool {
  if (HAND_RANGE) return i32x4.all_true(i32x4.lt_s(i32x4.add(x, i32x4.splat(2048)), i32x4.splat(-2147479552)));
  return i32x4.all_true(v128.and(i32x4.ge_u(x, i32x4.splat(2147481600)), i32x4.le_u(x, i32x4.splat(-2147481601))));
}

export function lumaWindowBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++, src += 16) count += u32(lumaWindow(v128.load(src)));
  return count;
}

export function sampleWindowBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++, src += 16) count += u32(sampleWindow(v128.load(src)));
  return count;
}

export function wordWindowBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++, src += 16) count += u32(wordWindow(v128.load(src)));
  return count;
}
