const signs: u64 = 0x8080808080808080;
const lowBits: u64 = 0x7f7f7f7f7f7f7f7f;
const alternating: u64 = 0x00ff00ff00ff00ff;

@inline function equal(word: u64, value: u64): u64 {
  const different = word ^ value;
  return ~(((different & lowBits) + lowBits) | different) & signs;
}

@inline function lines(word: u64): u64 {
  return equal(word, 0x0a0a0a0a0a0a0a0a) | equal(word, 0x0d0d0d0d0d0d0d0d);
}

@inline function first(word: u64, json: bool): u64 {
  const quotes = equal(word, 0x2222222222222222);
  if (!json) return quotes;
  return quotes | equal(word, 0x5c5c5c5c5c5c5c5c) | equal(word & 0xe0e0e0e0e0e0e0e0, 0);
}

@inline function second(word: u64, json: bool): u64 {
  if (!json) return equal(word, 0x2c2c2c2c2c2c2c2c);
  return lines(word) | equal(word, 0x0909090909090909) | equal(word, 0x2020202020202020);
}

@inline function third(word: u64, json: bool): u64 {
  return json ? word & ~(word << 1) & signs : lines(word);
}

@inline function reduce(bytes: u64): u32 {
  const pairs = (bytes & alternating) + ((bytes >> 8) & alternating);
  return u32((pairs * 0x0001000100010001) >> 48);
}

@inline function summarize(dst: usize, src: usize, blocks: u32, json: bool): void {
  let firstCount: u32 = 0, secondCount: u32 = 0, thirdCount: u32 = 0;
  const length = blocks << 4;
  while (blocks >= 64) {
    let a: u64 = 0, b: u64 = 0, c: u64 = 0;
    const end = src + 1024;
    do {
      const lo = load<u64>(src), hi = load<u64>(src, 8);
      a += (first(lo, json) >> 7) + (first(hi, json) >> 7);
      b += (second(lo, json) >> 7) + (second(hi, json) >> 7);
      c += (third(lo, json) >> 7) + (third(hi, json) >> 7);
      src += 16;
    } while (src != end);
    firstCount += reduce(a);
    secondCount += reduce(b);
    thirdCount += reduce(c);
    blocks -= 64;
  }
  while (blocks--) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    firstCount += u32(popcnt(first(lo, json) | (first(hi, json) >> 1)));
    secondCount += u32(popcnt(second(lo, json) | (second(hi, json) >> 1)));
    thirdCount += u32(popcnt(third(lo, json) | (third(hi, json) >> 1)));
    src += 16;
  }
  store<u32>(dst, firstCount);
  store<u32>(dst, json ? secondCount : secondCount + thirdCount, 4);
  store<u32>(dst, json ? length - thirdCount : thirdCount, 8);
}

export function summarizeJson(dst: usize, src: usize, blocks: u32): void {
  summarize(dst, src, blocks, true);
}

export function summarizeCsv(dst: usize, src: usize, blocks: u32): void {
  summarize(dst, src, blocks, false);
}
