import { sumUnsignedBytes } from "../../assembly/v128/word-memory";
import { compare } from "./scene";

@inline function total(value: v128): u32 {
  return u32(i32x4.extract_lane(value, 0)) + u32(i32x4.extract_lane(value, 1)) +
    u32(i32x4.extract_lane(value, 2)) + u32(i32x4.extract_lane(value, 3));
}

@inline function bytePairs(value: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value));
}

@inline function absDifference(a: v128, b: v128): v128 {
  return i8x16.sub(i8x16.max_u(a, b), i8x16.min_u(a, b));
}

@inline function squarePairs(difference: v128): v128 {
  const lo = i16x8.extend_low_i8x16_u(difference), hi = i16x8.extend_high_i8x16_u(difference);
  return i32x4.add(i32x4.dot_i16x8_s(lo, lo), i32x4.dot_i16x8_s(hi, hi));
}

@inline function wordBytePairs(word: u64): u64 {
  const mask: u64 = 0x00ff00ff00ff00ff;
  return (word & mask) + ((word >> 8) & mask);
}

@inline function groupBrightness(ptr: usize): u32 {
  const p0 = wordBytePairs(load<u64>(ptr)) + wordBytePairs(load<u64>(ptr, 8));
  const p1 = wordBytePairs(load<u64>(ptr, 16)) + wordBytePairs(load<u64>(ptr, 24));
  const p2 = wordBytePairs(load<u64>(ptr, 32)) + wordBytePairs(load<u64>(ptr, 40));
  const p3 = wordBytePairs(load<u64>(ptr, 48)) + wordBytePairs(load<u64>(ptr, 56));
  return u32(((p0 + p1 + p2 + p3) * 0x0001000100010001) >> 48);
}

function scheduled(dst: usize, a: usize, b: usize, blocks: u32): void {
  let absolute = i32x4.splat(0), squared = i32x4.splat(0), brightness = i32x4.splat(0);
  let packedBrightness: u32 = 0;
  if (SCENE_GP_LIGHT == 3) {
    while (blocks >= 4) {
      const d0 = absDifference(v128.load(a), v128.load(b));
      const d1 = absDifference(v128.load(a, 16), v128.load(b, 16));
      const d2 = absDifference(v128.load(a, 32), v128.load(b, 32));
      const d3 = absDifference(v128.load(a, 48), v128.load(b, 48));
      packedBrightness += groupBrightness(a);
      absolute = i32x4.add(i32x4.add(absolute, bytePairs(d0)), bytePairs(d1));
      absolute = i32x4.add(i32x4.add(absolute, bytePairs(d2)), bytePairs(d3));
      squared = i32x4.add(i32x4.add(squared, squarePairs(d0)), squarePairs(d1));
      squared = i32x4.add(i32x4.add(squared, squarePairs(d2)), squarePairs(d3));
      a += 64;
      b += 64;
      blocks -= 4;
    }
  }
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    if (SCENE_GP_LIGHT == 1) {
      packedBrightness += sumUnsignedBytes(i64x2.extract_lane(x, 0), i64x2.extract_lane(x, 1));
    } else if (SCENE_GP_LIGHT >= 2) {
      packedBrightness += sumUnsignedBytes(load<u64>(a), load<u64>(a, 8));
    } else {
      brightness = i32x4.add(brightness, bytePairs(x));
    }
    if (!SCENE_SKIP_EQUAL || v128.any_true(v128.xor(x, y))) {
      const difference = absDifference(x, y);
      squared = i32x4.add(squared, squarePairs(difference));
      absolute = i32x4.add(absolute, bytePairs(difference));
    }
    a += 16;
    b += 16;
  }
  store<u32>(dst, total(absolute));
  store<u32>(dst, total(squared), 4);
  store<u32>(dst, SCENE_GP_LIGHT ? packedBrightness : total(brightness), 8);
}

export function compareRaster(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (SCENE_GP_LIGHT || SCENE_SKIP_EQUAL) scheduled(dst, a, b, blocks);
  else compare(a, b, blocks, dst);
}
