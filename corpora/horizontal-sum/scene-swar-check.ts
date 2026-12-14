import { compare } from "./scene";

@inline function total(value: v128): u32 {
  return u32(i32x4.extract_lane(value, 0)) + u32(i32x4.extract_lane(value, 1)) +
    u32(i32x4.extract_lane(value, 2)) + u32(i32x4.extract_lane(value, 3));
}

@inline function halfwords(value: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(value);
}

export function storeByteSquares(dst: usize, src: usize): void {
  const samples = v128.load(src);
  const low = i16x8.extend_low_i8x16_u(samples);
  v128.store(dst, i32x4.add(
    i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_u(samples), i16x8.extend_high_i8x16_u(samples)),
    i32x4.dot_i16x8_s(low, low),
  ));
}

// Correlate four groups of image samples against a second byte plane.
export function storeByteProducts(dst: usize, a: usize, b: usize): void {
  const x = v128.load(a), y = v128.load(b);
  const lowX = i16x8.extend_low_i8x16_u(x), lowY = i16x8.extend_low_i8x16_u(y);
  v128.store(dst, i32x4.add(
    i32x4.dot_i16x8_s(lowX, lowY),
    i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_u(y), i16x8.extend_high_i8x16_u(x)),
  ));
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

  for (let pair: u32 = 0; pair < 65536; ++pair) {
    for (let lane: usize = 0; lane < 8; ++lane) {
      store<u8>(base + 2 * lane, u8(pair + 61 * u32(lane)));
      store<u8>(base + 2 * lane + 1, u8((pair >> 8) + 23 * u32(lane)));
      store<u8>(right + 2 * lane, u8((pair >> 8) + 37 * u32(lane)));
      store<u8>(right + 2 * lane + 1, u8(pair + 29 * u32(lane)));
    }
    storeByteSquares(output, base);
    for (let lane: usize = 0; lane < 4; ++lane) {
      const x = u32(load<u8>(base + 2 * lane)), y = u32(load<u8>(base + 2 * lane + 1));
      const z = u32(load<u8>(base + 8 + 2 * lane)), w = u32(load<u8>(base + 9 + 2 * lane));
      if (load<u32>(output + 4 * lane) != x * x + y * y + z * z + w * w) unreachable();
    }
    storeByteProducts(output, base, right);
    for (let lane: usize = 0; lane < 4; ++lane) {
      const offset: usize = 2 * lane;
      const low = u32(load<u8>(base + offset)) * u32(load<u8>(right + offset)) +
        u32(load<u8>(base + offset, 1)) * u32(load<u8>(right + offset, 1));
      const high = u32(load<u8>(base + offset, 8)) * u32(load<u8>(right + offset, 8)) +
        u32(load<u8>(base + offset, 9)) * u32(load<u8>(right + offset, 9));
      if (load<u32>(output + 4 * lane) != low + high) unreachable();
    }
  }
  memory.fill(base, 255, 16);
  storeByteSquares(output, base);
  for (let lane: usize = 0; lane < 4; ++lane) {
    if (load<u32>(output + 4 * lane) != 4 * 255 * 255) unreachable();
  }
  memory.fill(right, 255, 16);
  storeByteProducts(output, base, right);
  for (let lane: usize = 0; lane < 4; ++lane) {
    if (load<u32>(output + 4 * lane) != 4 * 255 * 255) unreachable();
  }
}
