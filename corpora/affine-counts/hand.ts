import { escapes, whitespace } from "./predicates";
import * as plain from "./index";

class Sizing {}
class Escapes {}
class Whitespace {}
class NonAscii {}

@inline
function lanes<Operation>(p: usize): v128 {
  const a = v128.load(p);
  if (idof<Operation>() == idof<Sizing>()) {
    const nonAscii = i16x8.ge_u(a, i16x8.splat(128));
    const three = i16x8.ge_u(a, i16x8.splat(2048));
    return WIDE ? i16x8.add(nonAscii, three) : i8x16.narrow_i16x8_s(nonAscii, three);
  }
  if (idof<Operation>() == idof<Escapes>()) {
    const x = escapes(a), y = escapes(v128.load(p, 16));
    return WIDE ? i16x8.add(x, y) : i8x16.narrow_i16x8_s(x, y);
  }
  if (idof<Operation>() == idof<Whitespace>()) {
    const x = whitespace(a), y = whitespace(v128.load(p, 16));
    return WIDE ? i16x8.add(x, y) : i8x16.narrow_i16x8_s(x, y);
  }
  const nonAscii = i16x8.ge_u(a, i16x8.splat(128));
  return WIDE ? nonAscii : i8x16.narrow_i16x8_s(nonAscii, i8x16.splat(0));
}

@inline
function accumulate<Operation>(sum: v128, p: usize): v128 {
  const delta = lanes<Operation>(p);
  return WIDE ? i16x8.sub(sum, delta) : i8x16.sub(sum, delta);
}

@inline
function batch<Operation>(p: usize, blocks: u32): u32 {
  const paired = idof<Operation>() == idof<Escapes>() || idof<Operation>() == idof<Whitespace>();
  const step: usize = paired ? 32 : 16;
  const batchBlocks: u32 = paired ? 128 : 64;
  let count: u32 = 0;
  while (blocks >= batchBlocks) {
    let a = i8x16.splat(0), b = a, c = a, d = a;
    const end = p + step * 64;
    do {
      a = accumulate<Operation>(a, p);
      b = accumulate<Operation>(b, p + step);
      c = accumulate<Operation>(c, p + 2 * step);
      d = accumulate<Operation>(d, p + 3 * step);
      p += 4 * step;
    } while (p != end);
    const words = WIDE ? i16x8.add(i16x8.add(a, b), i16x8.add(c, d)) :
      i16x8.extadd_pairwise_i8x16_u(i8x16.add(i8x16.add(a, b), i8x16.add(c, d)));
    const sums = i32x4.extadd_pairwise_i16x8_u(words);
    count += i32x4.extract_lane(sums, 0) + i32x4.extract_lane(sums, 1) +
      i32x4.extract_lane(sums, 2) + i32x4.extract_lane(sums, 3);
    if (idof<Operation>() == idof<Sizing>()) count += 64 * 8;
    blocks -= batchBlocks;
  }
  if (idof<Operation>() == idof<Sizing>()) return count + plain.bmpByteLength(p, blocks);
  if (idof<Operation>() == idof<Escapes>()) return count + plain.jsonEscapeCount(p, blocks);
  if (idof<Operation>() == idof<Whitespace>()) return count + plain.jsonSpaceCount(p, blocks);
  return count + plain.nonAsciiUtf16(p, blocks);
}

export function bmpByteLength(p: usize, blocks: u32): u32 {
  return batch<Sizing>(p, blocks);
}

export function jsonEscapeCount(p: usize, blocks: u32): u32 {
  return batch<Escapes>(p, blocks);
}

export function jsonSpaceCount(p: usize, blocks: u32): u32 {
  return batch<Whitespace>(p, blocks);
}

export function nonAsciiUtf16(p: usize, blocks: u32): u32 {
  return batch<NonAscii>(p, blocks);
}
