// Packed-word prefix scans for three lane widths. Each reports the
// location of the first lane outside its inclusive interval.
export function channelRun(p: usize, end: usize): usize {
  if (p >= end) return p;
  let left = end - p;
  while (left >= 8) {
    const delta = load<u64>(p) - 0xc0c0_c0c0_c0c0_c0c0;
    const stop = (delta | (delta + 0x0101_0101_0101_0101)) & 0xf0f0_f0f0_f0f0_f0f0;
    if (stop) return p + (usize(ctz(stop)) >> 3);
    p += 8;
    left -= 8;
  }
  while (left && <u32>(load<u8>(p) - 192) <= 14) {
    ++p;
    --left;
  }
  return p;
}

export function codeUnitRun(cursor: usize, bound: usize): usize {
  if (cursor >= bound) return cursor;
  let count = bound - cursor;
  while (count >= 8) {
    const diff = load<u64>(cursor) - 0x0030_0030_0030_0030;
    const out = (diff | (diff + 0x0006_0006_0006_0006)) & 0xfff0_fff0_fff0_fff0;
    if (out) return cursor + ((usize(ctz(out)) >> 4) << 1);
    cursor += 8;
    count -= 8;
  }
  while (count >= 2 && <u32>(load<u16>(cursor) - 48) <= 9) {
    cursor += 2;
    count -= 2;
  }
  return cursor;
}

export function taggedRun(src: usize, end: usize): usize {
  if (src >= end) return src;
  let remaining = end - src;
  while (remaining >= 8) {
    const offsets = load<u64>(src) - 0xffff_ff00_ffff_ff00;
    const invalid = (offsets | (offsets + 0x0000_0080_0000_0080)) & 0xffff_ff00_ffff_ff00;
    if (invalid) return src + ((usize(ctz(invalid)) >> 5) << 2);
    src += 8;
    remaining -= 8;
  }
  while (remaining >= 4 && load<u32>(src) - 0xffff_ff00 <= 127) {
    src += 4;
    remaining -= 4;
  }
  return src;
}

export function wrappedInterval(ptr: usize, end: usize): usize {
  let bytes = end - ptr;
  while (bytes >= 8) {
    const delta = load<u64>(ptr) - 0xfff1_fff1_fff1_fff1;
    const stop = (delta | (delta + 0x0006_0006_0006_0006)) & 0xfff0_fff0_fff0_fff0;
    if (stop) return ptr + ((usize(ctz(stop)) >> 4) << 1);
    ptr += 8;
    bytes -= 8;
  }
  return ptr;
}
