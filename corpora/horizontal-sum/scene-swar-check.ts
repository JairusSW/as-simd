import { compare } from "./scene";

@inline function total(value: v128): u32 {
  return u32(i32x4.extract_lane(value, 0)) + u32(i32x4.extract_lane(value, 1)) +
    u32(i32x4.extract_lane(value, 2)) + u32(i32x4.extract_lane(value, 3));
}

@inline function halfwords(value: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(value);
}

export function verify(): void {
  const base = usize(memory.grow(3)) << 16;
  const size: usize = 65536;
  const right = base + size + 3;
  const output = right + size + 5;
  let absolute: u32 = 0, squared: u32 = 0, light: u32 = 0;
  for (let i: usize = 0; i < size; ++i) {
    const x = u32(u8(i * 31 + (i >> 9)));
    const y = u32(u8(i * 7 + (i >> 4)));
    store<u8>(base + i, x);
    store<u8>(right + i, y);
    const diff = abs(i32(x) - i32(y));
    absolute += u32(diff);
    squared += u32(diff * diff);
    light += x;
  }
  compare(base, right, u32(size >> 4), output);
  if (load<u32>(output) != absolute || load<u32>(output, 4) != squared || load<u32>(output, 8) != light)
    unreachable();

  let expected: u32 = 0;
  for (let i: usize = 0; i < 16; i += 2) expected += load<u16>(right + i);
  const samples = v128.load(right);
  if (total(halfwords(samples)) != expected) unreachable();
}
