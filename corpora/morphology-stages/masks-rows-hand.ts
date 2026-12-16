import * as ordered from "./masks-rows";

@inline function predicate(a: usize, b: usize, c: usize, d: usize, kind: i32): v128 {
  const x = v128.load(a), y = v128.load(b), z = v128.load(c);
  if (kind == 0)
    return i8x16.gt_u(i8x16.max_u(i8x16.max_u(x, y), z), i8x16.splat(-25));
  const w = v128.load(d);
  if (kind == 2)
    return i16x8.le_s(i16x8.max_s(i16x8.max_s(x, y), i16x8.max_s(z, w)), i16x8.splat(28000));
  const value = i8x16.min_u(i8x16.min_u(x, y), i8x16.min_u(z, w));
  return kind == 1 ? i8x16.gt_u(value, i8x16.splat(13)) : i8x16.le_u(value, i8x16.splat(8));
}

@inline function readColumn(a: usize, b: usize, c: usize, d: usize, kind: i32, offset: usize): v128 {
  return predicate(a + offset, b + offset, c + offset, d + offset, kind);
}

@inline function horizontal(bits: u64, kind: i32): u32 {
  if (kind == 1 || kind == 2) {
    const pair = bits & (bits >> 1);
    return u32(pair & (pair >> 2) & (bits >> 4));
  }
  const pair = bits | (bits >> 1);
  if (kind == 0) return u32(pair | (bits >> 2));
  const four = pair | (pair >> 2);
  return u32(four | (four >> 4) | (bits >> 8));
}

@inline function safeRow(row: usize, dst: usize, span: u64, limit: u64): bool {
  const end = u64(row) + span;
  return end <= limit && (dst <= row || u64(dst) >= end);
}

@inline function stream(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32, kind: i32): u32 {
  if (blocks < 5) return 0;
  const limit = u64(memory.size()) << 16;
  const span = u64(blocks) * 16 + (kind == 0 ? 2 : kind == 1 ? 4 : 8);
  if (u64(dst) + u64(blocks) * 2 > limit ||
      !safeRow(a, dst, span, limit) || !safeRow(b, dst, span, limit) || !safeRow(c, dst, span, limit) ||
      (kind != 0 && !safeRow(d, dst, span, limit))) return 0;

  const seed = readColumn(a, b, c, d, kind, 0);
  let previous = kind == 2 ? u32(i16x8.bitmask(seed)) : u32(i8x16.bitmask(seed));
  let done: u32 = 0;
  while (blocks - done > 4) {
    const input = usize(done) * 16;
    const output = dst + usize(done) * 2;
    const p0 = readColumn(a, b, c, d, kind, input + 16);
    const p1 = readColumn(a, b, c, d, kind, input + 32);
    const p2 = readColumn(a, b, c, d, kind, input + 48);
    const p3 = readColumn(a, b, c, d, kind, input + 64);
    if (kind == 2) {
      const lo = u32(i8x16.bitmask(i8x16.narrow_i16x8_s(p0, p1)));
      const hi = u32(i8x16.bitmask(i8x16.narrow_i16x8_s(p2, p3)));
      const masks = u64(horizontal(u64(previous) | (u64(lo) << 8) | (u64(hi) << 24), kind));
      const pairs = (masks | (masks << 16)) & 0x0000ffff0000ffff;
      store<u64>(output, (pairs | (pairs << 8)) & 0x00ff00ff00ff00ff);
      previous = hi >> 8;
    } else {
      const first = u64(i8x16.bitmask(p0)), second = u64(i8x16.bitmask(p1));
      const third = u64(i8x16.bitmask(p2)), fourth = u64(i8x16.bitmask(p3));
      store<u32>(output, horizontal(u64(previous) | (first << 16) | (second << 32), kind));
      store<u32>(output, horizontal(second | (third << 16) | (fourth << 32), kind), 4);
      previous = u32(fourth);
    }
    done += 4;
  }
  return done;
}

export function dilateMask3x3(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  const done = stream(dst, a, b, c, d, blocks, 0);
  const n = usize(done) * 16;
  ordered.dilateMask3x3(dst + done * 2, a + n, b + n, c + n, d, blocks - done);
}

export function erodeMask4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  const done = stream(dst, a, b, c, d, blocks, 1);
  const n = usize(done) * 16;
  ordered.erodeMask4x5(dst + done * 2, a + n, b + n, c + n, d + n, blocks - done);
}

export function depthMask4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  const done = stream(dst, a, b, c, d, blocks, 2);
  const n = usize(done) * 16;
  ordered.depthMask4x5(dst + done * 2, a + n, b + n, c + n, d + n, blocks - done);
}

export function erodeMask4x9(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  const done = stream(dst, a, b, c, d, blocks, 3);
  const n = usize(done) * 16;
  ordered.erodeMask4x9(dst + done * 2, a + n, b + n, c + n, d + n, blocks - done);
}
