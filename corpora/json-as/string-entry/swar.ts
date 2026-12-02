// Probe the first four UTF-16 code units, then continue with the SIMD loop.
@inline
export function entryOffset(ptr: usize): usize {
  const word = load<u64>(ptr);
  const high: u64 = 0x8000800080008000;
  const one: u64 = 0x0001000100010001;
  const quote = word ^ 0x0022002200220022;
  const slash = word ^ 0x005c005c005c005c;
  const control = ~(((word | high) - 0x0020002000200020) | word);
  const mask = (((quote - one) & ~quote) | ((slash - one) & ~slash) | control) & high;
  return (usize(ctz(mask)) >> 4) << 1;
}
