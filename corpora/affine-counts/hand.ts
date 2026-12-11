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
    return i8x16.narrow_i16x8_s(i16x8.ge_u(a, i16x8.splat(128)), i16x8.ge_u(a, i16x8.splat(2048)));
  }
  if (idof<Operation>() == idof<Escapes>())
    return i8x16.narrow_i16x8_s(escapes(a), escapes(v128.load(p, 16)));
  if (idof<Operation>() == idof<Whitespace>())
    return i8x16.narrow_i16x8_s(whitespace(a), whitespace(v128.load(p, 16)));
  return i8x16.narrow_i16x8_s(i16x8.ge_u(a, i16x8.splat(128)), i16x8.splat(0));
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
      a = i8x16.sub(a, lanes<Operation>(p));
      b = i8x16.sub(b, lanes<Operation>(p + step));
      c = i8x16.sub(c, lanes<Operation>(p + 2 * step));
      d = i8x16.sub(d, lanes<Operation>(p + 3 * step));
      p += 4 * step;
    } while (p != end);
    const bytes = i8x16.add(i8x16.add(a, b), i8x16.add(c, d));
    const sums = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(bytes));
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
