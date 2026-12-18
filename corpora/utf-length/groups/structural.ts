// Length of UTF-8 output for little-endian 16-bit code units.
function vectorBytes(units: v128): i32 {
  const atLeastTwo = i16x8.ge_u(units, v128.splat<u16>(0x80));
  const atLeastThree = i16x8.ge_u(units, v128.splat<u16>(0x800));
  let count = 8 + popcnt<i32>(i16x8.bitmask(atLeastTwo)) + popcnt<i32>(i16x8.bitmask(atLeastThree));
  const surrogate = i16x8.eq(v128.and(units, v128.splat<u16>(0xf800)), v128.splat<u16>(0xd800));
  const occupied = <u32>i16x8.bitmask(surrogate);
  if (occupied) {
    const trails = i16x8.eq(v128.and(units, v128.splat<u16>(0xfc00)), v128.splat<u16>(0xdc00));
    const trailing = <u32>i16x8.bitmask(trails);
    const leading = occupied ^ trailing;
    if (trailing != (leading << 1)) return -1;
    count -= 2 * popcnt<i32>(trailing);
  }
  return count;
}

export function measureEncoded(address: usize, units: i32): i32 {
  if (units <= 0) return 0;
  let unit: i32 = 0;
  let bytes: i32 = 0;
  if (ASC_FEATURE_SIMD) {
    while (unit + 32 <= units) {
      const p = address + (<usize>unit << 1);
      const first = v128.load(p);
      const second = v128.load(p, 16);
      const third = v128.load(p, 32);
      const fourth = v128.load(p, 48);
      const combined = v128.or(v128.or(first, second), v128.or(third, fourth));
      if (!v128.any_true(v128.and(combined, v128.splat<u16>(0xff80)))) {
        bytes += 32;
        unit += 32;
        continue;
      }
      const n0 = vectorBytes(first);
      if (n0 < 0) break;
      const n1 = vectorBytes(second);
      if (n1 < 0) break;
      const n2 = vectorBytes(third);
      if (n2 < 0) break;
      const n3 = vectorBytes(fourth);
      if (n3 < 0) break;
      bytes += n0 + n1 + n2 + n3;
      unit += 32;
    }
    while (unit + 8 <= units) {
      const n = vectorBytes(v128.load(address + (<usize>unit << 1)));
      if (n < 0) break;
      bytes += n;
      unit += 8;
    }
  }
  while (unit < units) {
    const current: u32 = load<u16>(address + (<usize>unit << 1));
    if (current < 0x80) { bytes += 1; unit += 1; }
    else if (current < 0x800) { bytes += 2; unit += 1; }
    else if (current < 0xd800 || current >= 0xe000) { bytes += 3; unit += 1; }
    else if (current < 0xdc00) {
      if (unit + 1 >= units) return 0;
      const next: u32 = load<u16>(address + (<usize>(unit + 1) << 1));
      if (next < 0xdc00 || next >= 0xe000) return 0;
      bytes += 4;
      unit += 2;
    } else {
      return 0;
    }
  }
  return bytes;
}
