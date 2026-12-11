@inline function finish(value: v128, original: v128, kind: i32): v128 {
  if (kind == 0) return v128.and(original, i8x16.gt_u(value, i8x16.splat(95)));
  if (kind == 1) return i16x8.sub(value, original);
  return v128.xor(value, i32x4(0, i32.MIN_VALUE, 0, i32.MIN_VALUE));
}

@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= u64(b) || u64(b) + span <= u64(a);
}

@inline function safe(dst: usize, intermediate: usize, a: usize, b: usize, blocks: u32): bool {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return u64(dst) + span <= limit && u64(intermediate) + span <= limit &&
    u64(a) + span <= limit && u64(b) + span <= limit &&
    disjoint(dst, intermediate, span) && (HAND_INPUT_ALIAS && dst == a || disjoint(dst, a, span)) &&
    disjoint(intermediate, a, span) && (HAND_INPUT_ALIAS && dst == b || disjoint(dst, b, span)) &&
    disjoint(intermediate, b, span);
}

@inline function adjustment(x: v128, b: usize, offset: usize, kind: i32): v128 {
  return kind == 0 ? i8x16.add_sat_u(x, i8x16.splat(24)) :
    kind == 1 ? i16x8.add_sat_s(x, v128.load(b + offset)) : f32x4.mul(x, f32x4.splat(0.75));
}

@inline function step(dst: usize, intermediate: usize, a: usize, b: usize, offset: usize, kind: i32): void {
  const x = v128.load(a + offset);
  const value = adjustment(x, b, offset, kind);
  v128.store(intermediate + offset, value);
  v128.store(dst + offset, finish(value, x, kind));
}

@inline function group(dst: usize, intermediate: usize, a: usize, b: usize, offset: usize, kind: i32): void {
  const x0 = v128.load(a + offset), x1 = v128.load(a + offset, 16);
  const x2 = v128.load(a + offset, 32), x3 = v128.load(a + offset, 48);
  const v0 = adjustment(x0, b, offset, kind), v1 = adjustment(x1, b, offset + 16, kind);
  const v2 = adjustment(x2, b, offset + 32, kind), v3 = adjustment(x3, b, offset + 48, kind);
  v128.store(intermediate + offset, v0);
  v128.store(intermediate + offset, v1, 16);
  v128.store(intermediate + offset, v2, 32);
  v128.store(intermediate + offset, v3, 48);
  v128.store(dst + offset, finish(v0, x0, kind));
  v128.store(dst + offset, finish(v1, x1, kind), 16);
  v128.store(dst + offset, finish(v2, x2, kind), 32);
  v128.store(dst + offset, finish(v3, x3, kind), 48);
}

@inline function handwritten(dst: usize, intermediate: usize, a: usize, b: usize, blocks: u32, kind: i32): void {
  let i: u32 = 0;
  for (; blocks - i >= 4; i += 4) {
    const offset = usize(i) << 4;
    if (HAND == 2) group(dst, intermediate, a, b, offset, kind);
    else {
      step(dst, intermediate, a, b, offset, kind);
      step(dst, intermediate, a, b, offset + 16, kind);
      step(dst, intermediate, a, b, offset + 32, kind);
      step(dst, intermediate, a, b, offset + 48, kind);
    }
  }
  for (; i < blocks; i++) step(dst, intermediate, a, b, usize(i) << 4, kind);
}

export function exposureAndHighlights(dst: usize, intermediate: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && blocks >= 8 && safe(dst, intermediate, a, a, blocks)) {
    handwritten(dst, intermediate, a, a, blocks, 0);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(intermediate + offset, i8x16.add_sat_u(v128.load(a + offset), i8x16.splat(24)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(
      v128.load(a + offset), i8x16.gt_u(v128.load(intermediate + offset), i8x16.splat(95)),
    ));
  }
}

export function mixAndResidual(dst: usize, intermediate: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && blocks >= 8 && safe(dst, intermediate, a, b, blocks)) {
    handwritten(dst, intermediate, a, b, blocks, 1);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(intermediate + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.sub(v128.load(intermediate + offset), v128.load(a + offset)));
  }
}

export function gainAndConjugate(dst: usize, intermediate: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && blocks >= 8 && safe(dst, intermediate, a, a, blocks)) {
    handwritten(dst, intermediate, a, a, blocks, 2);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(intermediate + offset, f32x4.mul(v128.load(a + offset), f32x4.splat(0.75)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(intermediate + offset), i32x4(0, i32.MIN_VALUE, 0, i32.MIN_VALUE)));
  }
}
