export {
  floatBits, encodeFloat, decodeFloat, encodeFloats, decodeFloats,
} from "as-simd/assembly/float";
export { dotFP4, dotPacked, addF32, mulF32, dotF32, addF64, mulF64, dotF64, dotMX } from "as-simd";
export { convertFloat16ToFP8 } from "as-simd";
export { convertFloat16BufferToFP8 } from "as-simd/assembly/float";
export { decodeE8M0, mxBlockBytes, encodeMX, decodeMX } from "as-simd/assembly/float";
export { decodeUE8M0, encodeMXAdjusted } from "as-simd";
import { dotF32, dotF64, encodeFloat64, FloatFormat } from "as-simd";
export { encodeFloat64 } from "as-simd/assembly/float";

// Batch scalar calls and pass NaN bits unchanged across the host boundary.
export function checkFloat64Codes(dst: usize, src: usize, count: usize, format: FloatFormat, saturate: bool): void {
  for (let i: usize = 0; i < count; ++i)
    store<u16>(dst + 2 * i, encodeFloat64(load<f64>(src + 8 * i), format, saturate));
}

// Observe result bits inside Wasm before crossing the host float boundary.
export function checkDotF32(dst: usize, a: usize, b: usize, count: usize): void {
  store<f32>(dst, dotF32(a, b, count));
}

export function checkDotF64(dst: usize, a: usize, b: usize, count: usize): void {
  store<f64>(dst, dotF64(a, b, count));
}
