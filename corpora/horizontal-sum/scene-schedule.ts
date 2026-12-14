import { sumUnsignedBytes } from "../../assembly/v128/word-memory";
import { compare } from "./scene";

@inline function total(value: v128): u32 {
  return u32(i32x4.extract_lane(value, 0)) + u32(i32x4.extract_lane(value, 1)) +
    u32(i32x4.extract_lane(value, 2)) + u32(i32x4.extract_lane(value, 3));
}

@inline function bytePairs(value: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value));
}

function scheduled(dst: usize, a: usize, b: usize, blocks: u32): void {
  let absolute = i32x4.splat(0), squared = i32x4.splat(0), brightness = i32x4.splat(0);
  let packedBrightness: u32 = 0;
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    if (SCENE_GP_LIGHT == 1) {
      packedBrightness += sumUnsignedBytes(i64x2.extract_lane(x, 0), i64x2.extract_lane(x, 1));
    } else if (SCENE_GP_LIGHT == 2) {
      packedBrightness += sumUnsignedBytes(load<u64>(a), load<u64>(a, 8));
    } else {
      brightness = i32x4.add(brightness, bytePairs(x));
    }
    if (!SCENE_SKIP_EQUAL || v128.any_true(v128.xor(x, y))) {
      const difference = i8x16.sub(i8x16.max_u(x, y), i8x16.min_u(x, y));
      const lo = i16x8.extend_low_i8x16_u(difference), hi = i16x8.extend_high_i8x16_u(difference);
      squared = i32x4.add(squared, i32x4.add(i32x4.dot_i16x8_s(lo, lo), i32x4.dot_i16x8_s(hi, hi)));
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
