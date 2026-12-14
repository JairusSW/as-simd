@inline function bytes(value: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value));
}

@inline function total(value: v128): u32 {
  return u32(i32x4.extract_lane(value, 0)) + u32(i32x4.extract_lane(value, 1)) +
    u32(i32x4.extract_lane(value, 2)) + u32(i32x4.extract_lane(value, 3));
}

@inline function scan<K>(dst: usize, a: usize, b: usize, blocks: u32): void {
  let light: u32 = 0, changed: u32 = 0;
  let saved = i32x4.splat(0);
  while (blocks--) {
    const x = v128.load(a, 1), y = v128.load(b, 1);
    changed += total(bytes(v128.xor(x, y)));
    if (isBoolean<K>()) store<u8>(a, 91, 1);
    if (isSigned<K>()) a += 1;
    light += total(saved = bytes(x));
    a += 16;
    b += 16;
  }
  store<u32>(dst, light);
  store<u32>(dst, changed, 4);
  store<i32>(dst, i32x4.extract_lane(saved, 3), 8);
}

export function readOnly(dst: usize, a: usize, b: usize, blocks: u32): void {
  scan<u32>(dst, a, b, blocks);
}

export function writesMemory(dst: usize, a: usize, b: usize, blocks: u32): void {
  scan<bool>(dst, a, b, blocks);
}

export function changesPointer(dst: usize, a: usize, b: usize, blocks: u32): void {
  scan<i32>(dst, a, b, blocks);
}
