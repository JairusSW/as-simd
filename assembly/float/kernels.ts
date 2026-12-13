// A boolean operation type selects multiplication; the other instantiation adds.
@inline function binary<T, Operation>(dst: usize, a: usize, b: usize, count: usize): void {
  if (ASC_FEATURE_SIMD) {
    const lanes = usize(16 / sizeof<T>());
    while (count >= lanes) {
      const x = v128.load(a), y = v128.load(b);
      if (sizeof<T>() == 4)
        v128.store(dst, isBoolean<Operation>() ? f32x4.mul(x, y) : f32x4.add(x, y));
      else
        v128.store(dst, isBoolean<Operation>() ? f64x2.mul(x, y) : f64x2.add(x, y));
      a += 16;
      b += 16;
      dst += 16;
      count -= lanes;
    }
  }
  for (let i: usize = 0; i < count; ++i) {
    const offset = i * sizeof<T>();
    const x = load<T>(a + offset), y = load<T>(b + offset);
    store<T>(dst + offset, isBoolean<Operation>() ? x * y : x + y);
  }
}

export function addF32(dst: usize, a: usize, b: usize, count: usize): void { binary<f32, void>(dst, a, b, count); }
export function mulF32(dst: usize, a: usize, b: usize, count: usize): void { binary<f32, bool>(dst, a, b, count); }
export function addF64(dst: usize, a: usize, b: usize, count: usize): void { binary<f64, void>(dst, a, b, count); }
export function mulF64(dst: usize, a: usize, b: usize, count: usize): void { binary<f64, bool>(dst, a, b, count); }

/** Dot product with four FP32 accumulators and an ordered scalar tail. */
export function dotF32(a: usize, b: usize, count: usize): f32 {
  let x: f32 = 0, y: f32 = 0, z: f32 = 0, w: f32 = 0;
  if (ASC_FEATURE_SIMD) {
    let acc = f32x4.splat(0);
    while (count >= 4) {
      acc = f32x4.add(acc, f32x4.mul(v128.load(a), v128.load(b)));
      a += 16;
      b += 16;
      count -= 4;
    }
    x = f32x4.extract_lane(acc, 0);
    y = f32x4.extract_lane(acc, 1);
    z = f32x4.extract_lane(acc, 2);
    w = f32x4.extract_lane(acc, 3);
  } else {
    while (count >= 4) {
      x += load<f32>(a) * load<f32>(b);
      y += load<f32>(a, 4) * load<f32>(b, 4);
      z += load<f32>(a, 8) * load<f32>(b, 8);
      w += load<f32>(a, 12) * load<f32>(b, 12);
      a += 16;
      b += 16;
      count -= 4;
    }
  }
  let sum = (x + y) + (z + w);
  for (let i: usize = 0; i < count; ++i) sum += load<f32>(a + 4 * i) * load<f32>(b + 4 * i);
  return sum;
}

/** Dot product with two FP64 accumulators and an ordered scalar tail. */
export function dotF64(a: usize, b: usize, count: usize): f64 {
  let x: f64 = 0, y: f64 = 0;
  if (ASC_FEATURE_SIMD) {
    let acc = f64x2.splat(0);
    while (count >= 2) {
      acc = f64x2.add(acc, f64x2.mul(v128.load(a), v128.load(b)));
      a += 16;
      b += 16;
      count -= 2;
    }
    x = f64x2.extract_lane(acc, 0);
    y = f64x2.extract_lane(acc, 1);
  } else {
    while (count >= 2) {
      x += load<f64>(a) * load<f64>(b);
      y += load<f64>(a, 8) * load<f64>(b, 8);
      a += 16;
      b += 16;
      count -= 2;
    }
  }
  const sum = x + y;
  return count != 0 ? sum + load<f64>(a) * load<f64>(b) : sum;
}
