// Each extra table advances the CRC contribution of one input byte by an
// additional zero byte. The tables occupy 2 KiB or 4 KiB for 4 or 8 slices.
const tables = memory.data(512 * SLICES);
let ready = false;

@inline function lookup(slice: i32, byte: u32): u32 {
  return load<u16>(tables + usize(slice << 9) + ((byte & 255) << 1));
}

export function slicedChecksum(p: usize, end: usize): u16 {
  if (!ready) {
    for (let i: u32 = 0; i < 256; i++) {
      let v = i << 8;
      for (let j = 0; j < 8; j++) v = (v << 1) ^ ((v & 0x8000) ? 0x8005 : 0);
      store<u16>(tables + i * 2, u16(v));
    }
    for (let slice = 1; slice < SLICES; slice++) {
      for (let i: u32 = 0; i < 256; i++) {
        const prev = lookup(slice - 1, i);
        store<u16>(tables + usize(slice << 9) + i * 2, u16((prev << 8) ^ lookup(0, prev >> 8)));
      }
    }
    ready = true;
  }
  let crc: u32 = 0;
  while (end - p >= usize(SLICES)) {
    const w = bswap<u32>(load<u32>(p)) ^ (crc << 16);
    crc = lookup(SLICES - 1, w >> 24) ^ lookup(SLICES - 2, w >> 16) ^
          lookup(SLICES - 3, w >> 8) ^ lookup(SLICES - 4, w);
    if (SLICES == 8) {
      const lo = load<u32>(p, 4);
      crc ^= lookup(3, lo) ^ lookup(2, lo >> 8) ^ lookup(1, lo >> 16) ^ lookup(0, lo >> 24);
    }
    p += usize(SLICES);
  }
  while (p < end) {
    crc = (crc << 8) ^ lookup(0, (crc >> 8) ^ load<u8>(p));
    p++;
  }
  return u16(crc);
}
