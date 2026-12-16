import { skipPrettyWhitespace_SIMD } from "./upstream";

// Each run starts on whitespace and is followed by one delimiter code unit.
export function scanIndentRuns(src: usize, blocks: u32): u32 {
  const end = src + (usize(blocks) << 4);
  let consumed: u32 = 0;
  while (src < end) {
    const next = skipPrettyWhitespace_SIMD(src, end);
    consumed += u32(next - src);
    src = next + 2;
  }
  return consumed;
}

export function __skipPrettyWhitespace(src: usize, end: usize): usize {
  return skipPrettyWhitespace_SIMD(src, end);
}

@lazy const SHADOWED = i16x8.splat(7);
let calls = 0;
function next(): i16 {
  ++calls;
  return 33;
}
@lazy const EFFECTFUL = i16x8.splat(next());

export function __checkShadow(src: usize): i32 {
  const SHADOWED = i16x8.splat(32);
  return i16x8.bitmask(i16x8.eq(v128.load(src), SHADOWED));
}

export function __checkEffect(src: usize): i32 {
  const mask = i16x8.bitmask(i16x8.eq(v128.load(src), EFFECTFUL));
  return mask + calls * 256;
}
