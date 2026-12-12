import * as plain from "../applications/buffers";

@inline
function vector<Operation>(x: v128, y: v128, old: v128): v128 {
  if (idof<Operation>() == idof<Mix>()) return i16x8.add_sat_s(x, y);
  if (idof<Operation>() == idof<Residual>()) return i16x8.sub(x, y);
  if (idof<Operation>() == idof<Blend>()) return i8x16.avgr_u(x, y);
  if (idof<Operation>() == idof<Difference>()) return v128.andnot(x, y);
  return v128.xor(v128.xor(x, y), old);
}

@inline
function group<Operation>(dst: usize, a: usize, b: usize): void {
  const parity = idof<Operation>() == idof<Parity>();
  const zero = i32x4.splat(0);
  const v0 = vector<Operation>(v128.load(a, 0), v128.load(b, 0),
    parity ? v128.load(dst, 0) : zero);
  const v1 = vector<Operation>(v128.load(a, 16), v128.load(b, 16),
    parity ? v128.load(dst, 16) : zero);
  const v2 = vector<Operation>(v128.load(a, 32), v128.load(b, 32),
    parity ? v128.load(dst, 32) : zero);
  const v3 = vector<Operation>(v128.load(a, 48), v128.load(b, 48),
    parity ? v128.load(dst, 48) : zero);
  v128.store(dst, v0);
  v128.store(dst, v1, 16);
  v128.store(dst, v2, 32);
  v128.store(dst, v3, 48);
}

@inline
function pair<Operation>(dst: usize, a: usize, b: usize, offset: usize): void {
  const descending = BUFFER_SCHEDULE == 5;
  const first: usize = offset + (descending ? 16 : 0);
  const second: usize = offset + (descending ? 0 : 16);
  const firstA = v128.load(a + first);
  const secondA = v128.load(a + second);
  const firstB = v128.load(b + first);
  const secondB = v128.load(b + second);
  const parity = idof<Operation>() == idof<Parity>();
  const oldFirst = parity ? v128.load(dst + first) : i32x4.splat(0);
  const oldSecond = parity ? v128.load(dst + second) : i32x4.splat(0);
  v128.store(dst + first, vector<Operation>(firstA, firstB, oldFirst));
  v128.store(dst + second, vector<Operation>(secondA, secondB, oldSecond));
}

@inline
function independent(dst: usize, src: usize, bytes: u64): bool {
  return dst <= src || <u64>src + bytes <= dst;
}

@inline
function run<Operation>(dst: usize, a: usize, b: usize, blocks: u32): void {
  const bytes = <u64>blocks << 4;
  const limit = <u64>memory.size() << 16;
  if (blocks >= 256 && bytes <= u32.MAX_VALUE && <u64>dst + bytes <= limit &&
      <u64>a + bytes <= limit && <u64>b + bytes <= limit &&
      independent(dst, a, bytes) && independent(dst, b, bytes)) {
    if (BUFFER_SCHEDULE == 3 && !(dst & 15)) {
      while (dst & 63) {
        const old = idof<Operation>() == idof<Parity>() ? v128.load(dst) : i32x4.splat(0);
        v128.store(dst, vector<Operation>(v128.load(a), v128.load(b), old));
        dst += 16;
        a += 16;
        b += 16;
        blocks--;
      }
    }
    const grouped = <usize>(blocks & ~3) << 4;
    blocks &= 3;
    if (BUFFER_SCHEDULE == 1) {
      for (let i: usize = 0; i != grouped; i += 64)
        group<Operation>(dst + i, a + i, b + i);
      dst += grouped;
      a += grouped;
      b += grouped;
    } else if (BUFFER_SCHEDULE == 2 || BUFFER_SCHEDULE >= 4) {
      dst += grouped;
      a += grouped;
      b += grouped;
      let i = -grouped;
      do {
        if (BUFFER_SCHEDULE == 2) {
          group<Operation>(dst + i, a + i, b + i);
        } else {
          pair<Operation>(dst + i, a + i, b + i, 0);
          pair<Operation>(dst + i, a + i, b + i, 32);
        }
        i += 64;
      } while (i);
    } else {
      let groups = grouped >> 6;
      do {
        group<Operation>(dst, a, b);
        dst += 64;
        a += 64;
        b += 64;
      } while (--groups);
    }
  }
  if (idof<Operation>() == idof<Mix>()) plain.pcmMix(dst, a, b, blocks);
  else if (idof<Operation>() == idof<Residual>()) plain.pcmResidual(dst, a, b, blocks);
  else if (idof<Operation>() == idof<Blend>()) plain.lumaBlend(dst, a, b, blocks);
  else if (idof<Operation>() == idof<Difference>()) plain.bitmapDifference(dst, a, b, blocks);
  else plain.raidParity(dst, a, b, blocks);
}

class Mix {}
class Residual {}
class Blend {}
class Difference {}
class Parity {}

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  run<Mix>(dst, a, b, blocks);
}

export function pcmResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  run<Residual>(dst, a, b, blocks);
}

export function lumaBlend(dst: usize, a: usize, b: usize, blocks: u32): void {
  run<Blend>(dst, a, b, blocks);
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  run<Difference>(dst, a, b, blocks);
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  run<Parity>(dst, a, b, blocks);
}
