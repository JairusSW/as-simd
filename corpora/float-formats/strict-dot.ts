import { dotF32, dotF64 } from "../../assembly/float/index";

// Correlate four interleaved FP32 channels, keeping an independent sum
// for each channel until the final reduction.
@inline function energy32(a: usize, b: usize, blocks: u32): f32 {
  let sum = f32x4.splat(0);
  while (blocks--) {
    sum = f32x4.add(sum, f32x4.mul(v128.load(a), v128.load(b)));
    a += 16;
    b += 16;
  }
  return (f32x4.extract_lane(sum, 0) + f32x4.extract_lane(sum, 1)) +
    (f32x4.extract_lane(sum, 2) + f32x4.extract_lane(sum, 3));
}

// FP64 template correlation with two ordered partial sums.
@inline function correlation64(a: usize, b: usize, blocks: u32): f64 {
  let sum = v128.splat<f64>(0.0);
  while (blocks--) {
    sum = v128.add<f64>(sum, v128.mul<f64>(v128.load(a), v128.load(b)));
    a += 16;
    b += 16;
  }
  return v128.extract_lane<f64>(sum, 0) + v128.extract_lane<f64>(sum, 1);
}

export function fp32Dot(dst: usize, a: usize, b: usize, blocks: u32): void {
  store<f32>(dst, HAND ? dotF32(a, b, usize(blocks) * 4) : energy32(a, b, blocks));
}

export function fp64Dot(dst: usize, a: usize, b: usize, blocks: u32): void {
  store<f64>(dst, HAND ? dotF64(a, b, usize(blocks) * 2) : correlation64(a, b, blocks));
}
