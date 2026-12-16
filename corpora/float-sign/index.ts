// The output is four f32 or two f64 accumulator lanes and a u32 sign count.
// A sign is the raw high bit, including for negative zeros and NaNs.
export function energyPolarity32(dst: usize, a: usize, b: usize, blocks: u32): void {
  let lanes = f32x4.splat(0);
  let signs: u32 = 0;
  while (blocks--) {
    const x = v128.load(a);
    lanes = f32x4.add(lanes, f32x4.mul(x, x));
    signs += popcnt(i32x4.bitmask(x));
    a += 16;
  }
  v128.store(dst, lanes);
  store<u32>(dst, signs, 16);
}

export function correlationPolarity32(dst: usize, a: usize, b: usize, blocks: u32): void {
  let lanes = f32x4.splat(0);
  let signs: u32 = 0;
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    lanes = f32x4.add(lanes, f32x4.mul(x, y));
    signs += popcnt(i32x4.bitmask(x));
    a += 16;
    b += 16;
  }
  v128.store(dst, lanes);
  store<u32>(dst, signs, 16);
}

export function energyPolarity64(dst: usize, a: usize, b: usize, blocks: u32): void {
  let lanes = f64x2.splat(0);
  let signs: u32 = 0;
  while (blocks--) {
    const x = v128.load(a);
    lanes = f64x2.add(lanes, f64x2.mul(x, x));
    signs += popcnt(i64x2.bitmask(x));
    a += 16;
  }
  v128.store(dst, lanes);
  store<u32>(dst, signs, 16);
}

// Analyze the energy of one channel and the polarity of a separate channel.
export function separatePolarity32(dst: usize, a: usize, b: usize, blocks: u32): void {
  let lanes = f32x4.splat(0);
  let signs: u32 = 0;
  while (blocks--) {
    const x = v128.load(a);
    lanes = f32x4.add(lanes, f32x4.mul(x, x));
    signs += popcnt(i32x4.bitmask(v128.load(b)));
    a += 16;
    b += 16;
  }
  v128.store(dst, lanes);
  store<u32>(dst, signs, 16);
}
